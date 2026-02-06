import { BrowserContext, Page, ElementHandle } from 'playwright';
import path from 'path';
import fs from 'fs';
import { launchBrowser } from './launcher.js';

// Fix: Resolve paths relative to THIS file
const PROJECT_ROOT = path.resolve(__dirname, '..');

const STORE_PATH = path.join(PROJECT_ROOT, 'session_store.json');

interface SessionStore {
  [taskId: string]: string; // taskId -> Gemini URL
}

export class GeminiBrowser {
  private context: BrowserContext | null = null;
  private store: SessionStore = {};
  // taskId -> Page mapping to keep tabs alive in memory
  private activePages: Map<string, Page> = new Map();

  constructor() {
    this.loadStore();
  }

  private loadStore() {
    if (fs.existsSync(STORE_PATH)) {
      this.store = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8'));
    }
  }

  private saveStore() {
    fs.writeFileSync(STORE_PATH, JSON.stringify(this.store, null, 2));
  }

  private async init() {
    if (this.context) return;
    
    console.error('Launching Headless Browser...');
    // DEBUG: Keep it visible until proven working
    this.context = await launchBrowser(false); 
  }

  async getPageForTask(taskId: string): Promise<Page> {
    await this.init();

    // 1. Check if page is already open in memory
    if (this.activePages.has(taskId)) {
      const page = this.activePages.get(taskId)!;
      if (!page.isClosed()) {
        await page.bringToFront();
        return page;
      }
      this.activePages.delete(taskId);
    }

    // 2. Check if we have a stored URL for this task
    const storedUrl = this.store[taskId];
    const page = await this.context!.newPage();

    if (storedUrl) {
      console.error(`Restoring session for ${taskId}: ${storedUrl}`);
      await page.goto(storedUrl);
    } else {
      console.error(`Creating new session for ${taskId}`);
      await page.goto('https://gemini.google.com/app');
      
      // RELAXED WAIT: Don't wait for network idle (Gemini always polls)
      // Just wait for the DOM to be ready
      await page.waitForLoadState('domcontentloaded');
      
      // Explicitly wait for the input area to confirm load
      try {
        await page.waitForSelector('rich-textarea, [contenteditable="true"]', { timeout: 15000 });
      } catch (e) {
        console.warn("Input selector wait timed out, proceeding anyway...");
      }
      
      // Save the NEW url
      const newUrl = page.url();
      this.store[taskId] = newUrl;
      this.saveStore();
    }

    this.activePages.set(taskId, page);
    return page;
  }

  async sendPrompt(taskId: string, text: string, filePaths: string[] = []): Promise<string> {
    const page = await this.getPageForTask(taskId);

    // 1. Handle File Uploads
    if (filePaths.length > 0) {
      // Gemini usually has a hidden file input or we need to trigger the plus button
      // Strategy: Find input[type="file"] - it exists in the DOM often even if hidden
      // If not, click the "Plus" button first.
      
      try {
        // Try to find the file input directly first
        let fileInput = await page.$('input[type="file"]');
        
        if (!fileInput) {
            // Click "Add to prompt" button (Plus icon) to reveal input
            // Selector might need tuning. Searching by aria-label often works.
            const plusButton = await page.getByLabel('Upload files', { exact: false }).first()
                             .or(page.getByLabel('Add files', { exact: false }).first())
                             .or(page.getByRole('button', { name: 'Add' }).first());
                             
            if (await plusButton.isVisible()) {
                await plusButton.click();
                
                // After clicking Plus, look for "Upload" menu item
                // Patiently wait for the menu to appear
                const uploadMenuItem = page.getByText('Upload from computer')
                                       .or(page.getByText('Upload image'))
                                       .or(page.getByText('Upload file'));
                
                try {
                    await uploadMenuItem.first().waitFor({ state: 'visible', timeout: 3000 });
                    
                    // If it's a menu, we might need a file chooser
                    const [fileChooser] = await Promise.all([
                        page.waitForEvent('filechooser'),
                        uploadMenuItem.first().click()
                    ]);
                    await fileChooser.setFiles(filePaths);
                    // Wait for upload thumbnail to process
                    await page.waitForTimeout(3000);
                    // Continue to send logic (don't return string, just break this block)
                    fileInput = null; // Mark as handled
                } catch (e) {
                    console.warn("Menu item not found or clickable, trying fallback input...");
                    // If no menu, maybe the input appeared?
                    fileInput = await page.$('input[type="file"]');
                }
            }
        }

        if (fileInput) {
           await fileInput.setInputFiles(filePaths);
           // Wait for upload to process (spinner to disappear)
           await page.waitForTimeout(2000); 
        } else {
           console.error("Could not find file input for upload.");
        }
      } catch (e) {
        console.error("File upload failed:", e);
      }
    }

    // 2. Type Prompt
    // Strategy: Click the rich-textarea. 
    console.error("Focusing editor...");
    
    // Try multiple selectors for robustness
    const editorSelectors = [
        'div[contenteditable="true"]',
        'rich-textarea > div',
        '[role="textbox"]'
    ];
    
    let editor = null;
    for (const sel of editorSelectors) {
        const el = page.locator(sel).first();
        if (await el.isVisible()) {
            editor = el;
            break;
        }
    }
    
    if (!editor) {
        console.error("Could not find editor! Dumping page structure...");
        // Log all buttons and inputs to see what we CAN see
        const buttons = await page.getByRole('button').all();
        console.log(`Found ${buttons.length} buttons.`);
        for (const b of buttons) {
            console.log("Button:", await b.getAttribute('aria-label'), await b.innerText());
        }
        
        throw new Error("Gemini Editor input box not found. UI might have changed.");
    }

    await editor.click();
    await editor.fill(text);
    // trigger input event just in case
    await editor.press('Space');
    await editor.press('Backspace');
    
    // 3. Send
    console.error("Clicking send...");
    // The send button is often an icon button without clear text.
    // It usually appears ONLY after typing.
    await page.waitForTimeout(1000); // Wait for UI update

    const sendSelectors = [
        'button[aria-label="Send prompt"]',
        'button[aria-label="Send"]',
        '.send-button', // common class
        'button > span.mat-mdc-button-touch-target' // Material button target
    ];
    
    let sendButton = null;
    for (const sel of sendSelectors) {
        const btn = page.locator(sel).first();
        if (await btn.isVisible()) {
            sendButton = btn;
            break;
        }
    }

    if (!sendButton) {
        // Fallback: Press Enter
        console.error("Send button not found, trying ENTER key...");
        await editor.press('Enter');
    } else {
        await sendButton.click();
    }

    // 4. Wait for Reply
    // Strategy: Wait for the "Stop responding" button to appear (generation started)
    // Then wait for it to DISAPPEAR (generation done).
    
    // Note: Gemini selectors are volatile. 
    // A robust way is to count the "model-response" elements, wait for count to increase, then wait for streaming to stop.
    
    console.error("Waiting for response...");
    
    // JS Evaluation Wait: The most robust way to handle streaming + thinking
    try {
        await page.waitForFunction(() => {
            const responses = document.querySelectorAll('model-response');
            if (responses.length === 0) return false;
            
            const lastResponse = responses[responses.length - 1] as HTMLElement;
            const text = lastResponse.innerText;
            
            // A. Check for "Thinking" state (Answer now button present)
            // Note: The button text might vary, but "Answer now" is the current signal
            // Use innerText for checking visible buttons
            if ((lastResponse as HTMLElement).innerText.includes("Answer now")) return false;
            
            // B. Check for streaming stability
            // We use a global variable on the window to track the last seen text/time
            // @ts-ignore
            if (!window._lastGeminiText || window._lastGeminiText !== text) {
                // @ts-ignore
                window._lastGeminiText = text;
                // @ts-ignore
                window._lastGeminiTime = Date.now();
                return false; // Changed recently
            }
            
            // If text hasn't changed for 1.5 seconds, assume generation is done
            // @ts-ignore
            return (Date.now() - window._lastGeminiTime) > 1500;
        }, null, { timeout: 60000 }); // 60s max wait for long generations
        
    } catch (e) {
        console.error("Wait for stability timed out (generation might be too long or stuck):", e);
        // We proceed anyway to grab what we have
    }
    
    // Final Extraction
    const responses = page.locator('model-response'); 
    
    if (await responses.count() > 0) {
        // Try to find the markdown content specifically to avoid "Thinking" headers
        const lastResponse = responses.last();
        
        // Gemini usually puts the text in a class that contains 'markdown' or just the body
        // We'll try to get the whole thing but filter out known UI noise if needed
        // Use textContent to avoid losing hidden text or whitespace
        let currentText = await lastResponse.textContent() || "";
        
        // Refinement: Try to get just the markdown part if it exists
        const markdownPart = lastResponse.locator('.markdown').first(); // or 'message-content'
        if (await markdownPart.isVisible()) {
            // Use innerText for markdown to preserve visual newlines (paragraphs, lists)
            // textContent joins blocks without spaces sometimes
            currentText = await markdownPart.innerText(); 
        } else {
            // Fallback: Get everything but strip the "Thinking" noise
            // Re-fetch using innerText to ensure formatting
            currentText = await lastResponse.innerText();
            if (currentText.includes("Answer now")) {
                    const parts = currentText.split("Answer now");
                    currentText = parts[parts.length - 1].trim();
            }
        }
        
        return currentText;
    }
    
    // Fallback if specific selectors fail (catch-all)
    return await page.evaluate(() => {
        return document.body.innerText; // Desperate fallback
    });
  }
}
