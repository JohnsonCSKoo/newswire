import { describe, expect, it } from 'vitest';
import { isPublicHttpUrl } from './net-guard';

describe('isPublicHttpUrl', () => {
  it.each([
    'https://example.com/a',
    'http://8.8.8.8/',
    'https://172.32.0.1/',
    'https://[2606:4700::1111]/',
    'https://fd-example.com/',
  ])('allows %s', (url) => expect(isPublicHttpUrl(url)).toBe(true));

  it.each([
    'http://localhost:3000/',
    'http://127.0.0.1/',
    'http://127.1/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://10.0.0.1/',
    'http://172.16.0.1/',
    'http://192.168.1.1/admin',
    'http://169.254.169.254/latest',
    'http://100.64.0.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://router/',
    'http://nas.local/',
    'http://app.localhost./',
    'https://user:pass@example.com/',
    'file:///etc/passwd',
    'data:text/html,x',
    'nonsense',
  ])('refuses %s', (url) => expect(isPublicHttpUrl(url)).toBe(false));
});
