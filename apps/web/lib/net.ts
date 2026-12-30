/**
 * What people are told when a request never got an answer, or got one with no
 * words of its own. The browser's version is "Failed to fetch", in English;
 * a server that is restarting says nothing at all.
 */
export const OFFLINE = 'Không kết nối được. Kiểm tra mạng rồi thử lại.';
const BUSY = 'Máy chủ đang bận. Thử lại sau ít phút.';

/** `fetch`, with a failure a person can read. */
export async function reach(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (e) {
    // Called off on purpose, which callers know by its name.
    if ((e as Error).name === 'AbortError') throw e;
    throw new Error(OFFLINE);
  }
}

/** The API's own message is already in Vietnamese; a crash's is not. */
export function whyFailed(res: Response, body: { message?: string; code?: string }): string {
  if (res.status >= 500 && !body.code) return BUSY;
  return body.message || BUSY;
}
