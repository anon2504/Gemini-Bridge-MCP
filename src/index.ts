#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from 'fs';
import path from 'path';
import { GeminiBrowser } from './browser.js';
import { parseGeminiResponse } from './protocol.js';

const SYSTEM_INSTRUCTION = `
You are an advanced coding agent.
INPUT FORMAT:
The user will provide file contexts (if any).
User questions will follow.

OUTPUT FORMAT:
1. conversational_response: Explain your thinking naturally.
2. file_actions:
   **IMPORTANT:** You MUST wrap your XML tags inside a Markdown Code Block (\`\`\`xml) to preserve formatting.

   \`\`\`xml
   <file_write path="/absolute/path.ext">
   [Full file content here]
   </file_write>
   \`\`\`

   - To WRITE LARGE FILES (Chunked to avoid timeouts):
     \`\`\`xml
     <file_append path="/absolute/path.ext">
     [Chunk 1 content]
     </file_append>
     \`\`\`
     ...
     \`\`\`xml
     <file_append path="/absolute/path.ext">
     [Chunk 2 content]
     </file_append>
     \`\`\`

   - To SEARCH/READ more files:
     \`\`\`xml
     <file_read path="/absolute/path/to/missing_file.ext" />
     \`\`\`

RESTRICTIONS:
- Always use the code block wrapper for file actions.
- For complex code, prefer splitting into multiple <file_append> blocks so the system can save progress.
`;

const browser = new GeminiBrowser();

const server = new McpServer({
  name: "gemini-bridge",
  version: "1.0.0",
});

server.tool(
  "ask_gemini",
  {
    prompt: z.string().describe("The coding task or question"),
    taskId: z.string().describe("Unique session ID for this task (e.g. 'task-1')"),
    filePaths: z.array(z.string()).optional().describe("Absolute paths of files to provide as context"),
  },
  async ({ prompt, taskId, filePaths = [] }) => {
    // 1. Initial Prompt Construction
    // We only add the System Instruction to the very first prompt?
    // Hard to track "first" efficiently without state. 
    // Gemini handles "reminders" well. Let's prepend it every time but make it short?
    // Or just trust the context. Let's prepend it to ensure strict adherence.
    
    let fullPrompt = `${SYSTEM_INSTRUCTION}\n\nUser Query: ${prompt}`;
    let currentFiles = filePaths;
    
    // MAX LOOPS to prevent infinite reading
    const MAX_LOOPS = 3;
    let loopCount = 0;
    
    let finalResponseText = "";

    while (loopCount < MAX_LOOPS) {
        // 0. Pre-process Files (The "Copy-Paste" Strategy)
        // Instead of uploading via browser, we read files here and paste them into the prompt.
        let fileContext = "";
        if (currentFiles.length > 0) {
            fileContext += "\n\n--- FILE CONTEXT ---\n";
            for (const filePath of currentFiles) {
                try {
                    if (fs.existsSync(filePath)) {
                        const content = fs.readFileSync(filePath, 'utf-8');
                        fileContext += `\nFile: ${filePath}\n\`\`\`\n${content}\n\`\`\`\n`;
                    } else {
                        console.warn(`[Bridge] File not found: ${filePath}`);
                    }
                } catch (err) {
                    console.error(`[Bridge] Error reading ${filePath}:`, err);
                }
            }
            fileContext += "\n--- END CONTEXT ---\n";
        }

        // Append context to prompt (or prepend? Prepend is usually better for context)
        // But we want the User Query to be prominent.
        // Let's append context after the query for "Here is the context" flow.
        const promptWithContext = fullPrompt + fileContext;

        // A. Send to Gemini
        console.error(`[Bridge] Loop ${loopCount}: Sending to Gemini...`);
        // Pass EMPTY array for filePaths since we embedded them in text
        const rawResponse = await browser.sendPrompt(taskId, promptWithContext, []); 
        
        // B. Parse
        const result = parseGeminiResponse(rawResponse);
        finalResponseText += result.text; // Accumulate text log?
        
        // C. Handle Writes (Immediate Action)
        for (const write of result.writes) {
            try {
                // Resolve path relative to CWD if it's not absolute
                const targetPath = path.isAbsolute(write.path) 
                    ? write.path 
                    : path.resolve(process.cwd(), write.path);
                    
                console.error(`[Bridge] Writing file: ${targetPath} (mode: ${write.mode})`);
                
                // Ensure dir exists
                fs.mkdirSync(path.dirname(targetPath), { recursive: true });
                
                if (write.mode === 'append') {
                    // For append, we simply append. 
                    // NOTE: If this is the FIRST chunk, the user (Gemini) should strictly use 'write' or we need to know to clear it?
                    // To be safe: Gemini usually does <write> then <append>? 
                    // Or we assume <append> is strictly append.
                    // Risk: If Gemini hallucinates and uses <append> for a new file, it works (creates it).
                    // If it uses <append> on existing garbage, it appends.
                    fs.appendFileSync(targetPath, write.content, 'utf-8');
                } else {
                    fs.writeFileSync(targetPath, write.content, 'utf-8');
                }
            } catch (error) {
                console.error(`[Bridge] ERROR writing file ${write.path}:`, error);
                finalResponseText += `\n❌ SYSTEM ERROR: Could not write file '${write.path}'. Reason: ${error}\n`;
            }
        }

        // D. Handle Reads (The Loop)
        if (result.reads.length > 0) {
            console.error(`[Bridge] Gemini requested reads: ${result.reads.map(r => r.path).join(', ')}`);
            
            // Prepare next iteration
            fullPrompt = "Here are the requested files. Please continue.";
            currentFiles = [];
            
            // Validate and gather files
            for (const read of result.reads) {
                if (fs.existsSync(read.path)) {
                    currentFiles.push(read.path);
                } else {
                    // Tell Gemini it failed?
                    // We can't really "tell" it easily without sending a prompt.
                    // We'll just skip it. or maybe prompt "File not found"?
                }
            }
            
            if (currentFiles.length === 0) {
                // Requested files don't exist, stop loop to avoid sticking
                break;
            }
            
            loopCount++;
        } else {
            // No more reads needed, we are done.
            break;
        }
    }

    return {
      content: [
        {
          type: "text",
          text: finalResponseText
        }
      ]
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Gemini Bridge MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error in main loop:", error);
  process.exit(1);
});
