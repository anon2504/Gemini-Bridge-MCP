import { chromium, BrowserContext } from 'playwright';
import path from 'path';

// Fix: Resolve paths relative to THIS file (launcher.ts)
// In CommonJS (which this compiles to), __dirname works
const PROJECT_ROOT = path.resolve(__dirname, '..'); 

export const USER_DATA_DIR = path.join(PROJECT_ROOT, 'gemini_profile');

export async function launchBrowser(headless: boolean = true): Promise<BrowserContext> {
    const context = await chromium.launchPersistentContext(USER_DATA_DIR, {
        headless: headless,
        executablePath: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
        ignoreDefaultArgs: ['--enable-automation'],
        args: [
            '--no-sandbox',
            '--disable-blink-features=AutomationControlled',
            '--start-maximized',
            '--disable-infobars',
            // Force isolation
            '--remote-debugging-port=0', // Avoid connecting to existing instance
            // '--user-data-dir=' + USER_DATA_DIR // REMOVED: Playwright handles this
        ]
    });

    await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', {
            get: () => undefined,
        });
    });

    return context;
}
