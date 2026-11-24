import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { getRssString } from '@astrojs/rss';

// Use the XML parser already required by RSS; no new test dependency.
const { XMLParser, XMLValidator } = createRequire(import.meta.resolve('@astrojs/rss'))('fast-xml-parser');
const payload = '</title><injected>unexpected</injected><title> & "测试"';
const base = { title: 'Fixture feed', description: 'Fixture description', site: 'https://example.com', items: [] };
async function parse(options) {
  const xml = await getRssString(options);
  assert.equal(XMLValidator.validate(xml), true);
  assert.ok(!xml.includes('<injected>'));
  return new XMLParser().parse(xml).rss.channel;
}

test('RSS channel text cannot inject XML elements and round-trips Unicode and ampersands', async () => {
  const channel = await parse({ ...base, title: payload, description: payload });
  assert.equal(channel.title, payload);
  assert.equal(channel.description, payload);
  assert.equal(channel.injected, undefined);
});

test('RSS item text cannot inject extra items, fields or duplicate article URLs', async () => {
  const channel = await parse({ ...base, items: [
    { title: payload, description: payload, author: payload, categories: [payload], link: '/problem/', pubDate: new Date('2026-01-01T00:00:00Z') },
    { title: 'Second', description: 'Actual second item', link: '/second/' }
  ] });
  assert.equal(channel.item.length, 2);
  assert.equal(channel.item[0].title, payload);
  assert.equal(channel.item[0].description, payload);
  assert.equal(channel.item[0].author, payload);
  assert.equal(channel.item[0].category, payload);
  assert.equal(channel.item[0].pubDate, 'Thu, 01 Jan 2026 00:00:00 GMT');
  assert.deepEqual(channel.item.map(item => item.link), ['https://example.com/problem/', 'https://example.com/second/']);
});
