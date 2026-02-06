import { launchBrowser, USER_DATA_DIR } from './launcher.js';

async function setupAuth() {
  console.log('----------------------------------------------------------------');
  console.log('GEMINI BRIDGE AUTHENTICATION');
  console.log('----------------------------------------------------------------');
  console.log(`User Data Directory: ${USER_DATA_DIR}`);
  
  // Use the shared launcher to ensure PROFILE consistency
  const context = await launchBrowser(false); 

  const page = await context.newPage();
  await page.goto('https://gemini.google.com/app');

  // Keep script alive until user closes browser
  context.on('close', () => {
    console.log('Browser closed. Authentication session saved.');
    process.exit(0);
  });
}

setupAuth().catch(console.error);
