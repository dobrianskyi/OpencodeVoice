/**
 * How the Rune plugin hands audio to the Node worker over stdin, which takes text lines. Base64 in Rune's script
 * engine is slow (a loop per 3 bytes), so the bytes go as one char per byte (U+0000..U+00FF), built with
 * `String.fromCharCode` in chunks, on a line of its own after a JSON header. Only `\`, newline and carriage return
 * are escaped, so the line survives line splitting.
 */

const ESCAPES: Record<string, string> = { "\\": "\\\\", "\n": "\\n", "\r": "\\r" }
const UNESCAPES: Record<string, string> = { "\\": "\\", n: "\n", r: "\r" }

/** One char per byte, escaped for a text line. */
export function encodeBytes(bytes: Uint8Array): string {
  let text = ""
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 8192, bytes.length)) as unknown as number[])
  }
  return text.replace(/[\\\n\r]/g, (char) => ESCAPES[char]!)
}

/** The bytes `encodeBytes` wrote, from the line as Node's readline read it (UTF-8 decoded). */
export function decodeBytes(line: string): Buffer {
  return Buffer.from(line.replace(/\\([\\nr])/g, (_, char: string) => UNESCAPES[char]!), "latin1")
}