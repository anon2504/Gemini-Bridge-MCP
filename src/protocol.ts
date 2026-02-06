export interface FileWrite {
  path: string;
  content: string;
  mode: 'write' | 'append';
}

export interface FileRead {
  path: string;
}

export interface ParseResult {
  text: string;
  writes: FileWrite[];
  reads: FileRead[];
}

export function parseGeminiResponse(raw: string): ParseResult {
  const writes: FileWrite[] = [];
  const reads: FileRead[] = [];
  let text = raw;

  // 1. Extract File Writes (Overwrite)
  const writeRegex = /<file_write\s+path=["']([^"']+)["']\s*>([\s\S]*?)<\/file_write>/gi;
  let match;
  while ((match = writeRegex.exec(raw)) !== null) {
    writes.push({
      path: match[1],
      content: match[2].trim(), // Remove leading/trailing newline from the tag itself
      mode: 'write'
    });
  }
  
  // Replace with confirmation
  text = text.replace(writeRegex, (m, p1) => `\n✅ SYSTEM: Bridge successfully wrote '${p1}' to disk.\n`);

  // 1b. Extract File Appends (Chunked)
  const appendRegex = /<file_append\s+path=["']([^"']+)["']\s*>([\s\S]*?)<\/file_append>/gi;
  while ((match = appendRegex.exec(raw)) !== null) {
    writes.push({
      path: match[1],
      content: match[2], // DON'T trim chunks, whitespace matters at boundaries!
      mode: 'append'
    });
  }

  // Replace with confirmation (Summary?)
  text = text.replace(appendRegex, (m, p1) => `\n✅ SYSTEM: Bridge appended data to '${p1}'.\n`);

  // 2. Extract File Reads
  const readRegex = /<file_read\s+path=["']([^"']+)["']\s*\/>/gi;
  while ((match = readRegex.exec(raw)) !== null) {
    reads.push({
      path: match[1]
    });
  }
  
  text = text.replace(readRegex, (m, p1) => `\n[ACTION: Reading file ${p1}]\n`);

  return { text, writes, reads };
}
