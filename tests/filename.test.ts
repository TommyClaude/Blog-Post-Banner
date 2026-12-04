// Names of exported banner files.
import { describe, expect, it } from 'vitest';
import { exportBaseName, slugify, urlSlug } from '../client/src/lib/filename';

describe('export file names', () => {
  it("takes the article's URL slug first", () => {
    expect(exportBaseName('https://yaycommerce.com/customize-label-for-woocommerce/', ['Customize Labels'])).toBe('customize-label-for-woocommerce');
    expect(exportBaseName('https://example.com/blog/2026/12/yaymail-shortcodes.html?utm=x', [])).toBe('yaymail-shortcodes');
  });

  it('falls back to the heading, then the name, when the link has no readable slug', () => {
    for (const url of ['https://example.com/?p=123', 'https://example.com/2026/12/48213/', 'https://example.com/index.html', null]) {
      expect(exportBaseName(url, ['Create a YayMail\nCustom Shortcode', 'Banner name'])).toBe('create-a-yaymail-custom-shortcode');
    }
    expect(exportBaseName(null, [null, 'Phí thanh toán đơn hàng'])).toBe('phi-thanh-toan-don-hang');
    expect(exportBaseName(null, [null, '   '])).toBe('banner');
  });

  it('keeps names short, cut between words and without a dangling small word', () => {
    const name = exportBaseName(null, ['How to Create a YayMail Custom Email Template for WooCommerce Orders and Refunds']);
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name).toBe('how-to-create-a-yaymail-custom-email-template');
    expect(exportBaseName(null, ['The Best Plugins for the'])).toBe('the-best-plugins');
  });

  it('makes plain ASCII slugs', () => {
    expect(slugify('Đổi màu nền — WooCommerce & Shopify!')).toBe('doi-mau-nen-woocommerce-shopify');
    expect(urlSlug('not a url')).toBeNull();
  });
});
