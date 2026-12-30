export const POE2_TRADE_URL = 'https://poe.game.qq.com/trade2';
export const POE2_LOGIN_URL = 'https://poe.game.qq.com/login?redir=%2Ftrade2';
export const POE2_COOKIE_DOMAIN = 'https://poe.game.qq.com';
export const LOGIN_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function isTrade2AuthenticatedUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.origin !== POE2_COOKIE_DOMAIN) return false;
    return parsed.pathname === '/trade2' || parsed.pathname.startsWith('/trade2/');
  } catch {
    return false;
  }
}

export async function verifyPoeSession(
  poesessid: string | null | undefined
): Promise<{ valid: boolean; reason?: 'missing' | 'expired'; offline?: boolean }> {
  const token = (poesessid || '').trim();
  if (!token) {
    return { valid: false, reason: 'missing' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);

  try {
    const res = await fetch(POE2_TRADE_URL, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': LOGIN_CHROME_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Cookie: `POESESSID=${token}`,
      },
      signal: controller.signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const location = (res.headers.get('location') || '').toLowerCase();
      if (location.includes('/login')) {
        return { valid: false, reason: 'expired' };
      }
      return { valid: true };
    }

    if (res.status === 401 || res.status === 403) {
      return { valid: false, reason: 'expired' };
    }

    if (res.ok) {
      const html = await res.text().catch(() => '');
      if (html.includes('登录流放之路账号') && html.includes('graph.qq.com/oauth2.0')) {
        return { valid: false, reason: 'expired' };
      }
      return { valid: true };
    }

    // Transient server errors shouldn't force re-login
    return { valid: true, offline: true };
  } catch {
    // Offline / timeout shouldn't falsely discard an existing stored session
    return { valid: true, offline: true };
  } finally {
    clearTimeout(timer);
  }
}
