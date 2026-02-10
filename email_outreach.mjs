/**
 * Email Outreach Automation Script
 * 
 * Usage:
 * 1. Install dependencies: npm install nodemailer
 * 2. Configure your SMTP settings below (Gmail, Outlook, etc.)
 * 3. Run: node email_outreach.js
 */

import nodemailer from 'nodemailer';
import fs from 'fs';
import path from 'path';

// --- CONFIGURATION ---
const SMTP_CONFIG = {
    service: 'gmail', // or 'outlook', 'hotmail', etc.
    auth: {
        user: 'devkbhalodia@gmail.com',
        pass: 'envk wyrl elzv lbcy'     // <--- REPLACE THIS (Google App Password, not login password)
    }
};

const SUBJECT = "Project Showcase: Gemini Bridge MCP (Local, Private, Free AI Agent)";

// --- TEMPLATE ---
const createBody = (name) => `
Hi ${name},

I'm a big fan of your content on AI engineering and coding workflows.

I built a tool called **Gemini Bridge MCP** that might interest you. 
It connects AI Editors (like Cursor/OpenCode) directly to the **Gemini 3 Pro Web Interface** running locally in your browser.

**Why?**
- **1M+ Token Context Window** for free (via the web UI).
- **Agentic Loop:** It can read your files, think, browse the web, and write code back to your disk.
- **Zero API Costs:** No per-token fees.

It uses Playwright to drive the browser via the Model Context Protocol (MCP).

Repo: https://github.com/anon2504/Gemini-Bridge-MCP

Would love to hear your thoughts if you ever review local AI tools!

Sincerly,
Dev
`;

// --- MAIN LOGIC ---

async function main() {
    console.log("🚀 Starting Outreach Automation...");

    // Read contacts
    const contactsPath = path.join(process.cwd(), 'contacts.json');
    if (!fs.existsSync(contactsPath)) {
        console.error("❌ contacts.json not found!");
        return;
    }
    const contacts = JSON.parse(fs.readFileSync(contactsPath, 'utf-8'));

    // Setup Transporter
    const transporter = nodemailer.createTransport(SMTP_CONFIG);

    for (const contact of contacts) {
        if (!contact.email || contact.email.includes("YOUR_")) {
            console.log(`Skipping invalid contact: ${contact.name}`);
            continue;
        }

        console.log(`\n📧 Sending to ${contact.name} <${contact.email}>...`);

        const mailOptions = {
            from: SMTP_CONFIG.auth.user,
            to: contact.email,
            subject: SUBJECT,
            text: createBody(contact.name)
        };

        try {
            await transporter.sendMail(mailOptions);
            console.log(`✅ Sent successfully!`);
        } catch (error) {
            console.error(`❌ Failed to send:`, error.message);
        }

        // Wait 5 seconds to be polite/avoid spam blocks
        await new Promise(resolve => setTimeout(resolve, 10000));
    }

    console.log("\n🎉 Outreach Complete.");
}

main().catch(console.error);
