import { GeminiBrowser } from './browser.js';

async function test() {
    console.log("Starting Debug Run...");
    const browser = new GeminiBrowser();
    
    try {
        console.log("Sending prompt...");
        const response = await browser.sendPrompt("debug-session-1", "What is the capital of France?");
        console.log("--------------------------------");
        console.log("RESPONSE RECEIVED:");
        console.log(response);
        console.log("--------------------------------");
    } catch (e) {
        console.error("ERROR:", e);
    }
}

test();
