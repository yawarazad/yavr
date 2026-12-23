// Messages on standard input and output, framed the way editors expect.
export function messages(host) {
  return {
    send(message) {
      const body = JSON.stringify(message);
      let size = 0;
      for (const c of body) {
        const code = c.codePointAt(0);
        size += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
      }
      host.write(`Content-Length: ${size}\r\n\r\n${body}`);
    },
    // Undefined means that the editor has gone, and null that the message was
    // not JSON.
    read() {
      let size;
      for (;;) {
        const header = host.readLine();
        if (header === undefined) return undefined;
        const line = header.replace(/\r$/, "");
        if (line === "") break;
        size = /^content-length:\s*(\d+)$/i.exec(line)?.[1] ?? size;
      }
      if (size === undefined) return undefined;
      const body = host.readExact(Number(size));
      if (body === null) return undefined;
      try {
        return JSON.parse(body);
      } catch {
        return null;
      }
    },
  };
}
