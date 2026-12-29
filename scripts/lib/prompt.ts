/** Ask for a secret on the terminal without showing it. Returns "" when there is no terminal to ask on. */
export async function askHidden(question: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) return "";
  stderr.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolve) => {
    let value = "";
    const finish = (result: string, code?: number) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      stderr.write("\n");
      if (code !== undefined) process.exit(code);
      resolve(result);
    };
    const onData = (chunk: string) => {
      // A paste arrives as one chunk, wrapped in ESC[200~ … ESC[201~ by terminals with bracketed paste.
      // eslint-disable-next-line no-control-regex
      for (const c of chunk.replace(/\x1b\[20[01]~/g, "")) {
        if (c === "\r" || c === "\n") {
          if (value) return finish(value);
          // A stray Enter, or a paste that starts with a line break: keep waiting instead of giving up.
          stderr.write("\nNothing received yet. Paste with a right-click, then press Enter (Ctrl+C cancels): ");
          continue;
        }
        if (c === "\x16") {
          stderr.write("\nThis terminal doesn't paste with Ctrl+V here. Right-click instead: ");
          continue;
        }
        if (c === "\u0003") return finish("", 130); // Ctrl+C
        if (c === "\b" || c === "\x7f") value = value.slice(0, -1);
        else if (c >= " ") value += c;
      }
    };
    stdin.on("data", onData);
  });
}
