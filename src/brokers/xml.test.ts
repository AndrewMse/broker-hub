import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readXml } from './xml.ts';

test('reads elements, attributes, text, entities, comments and CDATA', () => {
  const root = readXml(`<?xml version="1.0" encoding="UTF-8"?>
<!-- note -->
<a x="1 &amp; 2" y='&#65;&#x42;'>
  <b/>
  <c>one &lt; two <![CDATA[<raw>]]></c>
</a>
`)!;
  assert.equal(root.name, 'a');
  assert.deepEqual({ ...root.attrs }, { x: '1 & 2', y: 'AB' });
  assert.deepEqual(root.children.map((c) => c.name), ['b', 'c']);
  assert.equal(root.children[1].text, 'one < two <raw>');
});

test('a document type is refused', () => {
  assert.equal(readXml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'), null);
  assert.equal(readXml('<a><!DOCTYPE b></a>'), null);
});

test('damaged and cut-off files are failures, never a shorter answer', () => {
  const good = '<a n="2"><b v="x"/><b v="y"/></a>';
  assert.ok(readXml(good));
  for (let i = 0; i < good.length; i++) assert.equal(readXml(good.slice(0, i)), null, `cut at ${i}`);
  for (const bad of [
    '', 'not xml', '<a></b>', '<a><b></a></b>', '<a/><a/>', '<a/>rest', 'x<a/>', '<a x=1/>', '<a x="1" x="2"/>',
    '<a x="<"/>', '<a x="1"y="2"/>', '<a>&nope;</a>', '<a>a & b</a>', '<a x="&#0;"/>', '<a><!-- </a>', '<a><![CDATA[x</a>',
    '<a><?pi </a>', '<a>\u0000</a>', '<a <b/></a>',
  ]) {
    assert.equal(readXml(bad), null, bad);
  }
});

test('absurd nesting and size are refused', () => {
  assert.equal(readXml('<a>'.repeat(200) + '</a>'.repeat(200)), null);
  assert.equal(readXml(`<a>${' '.repeat(21_000_000)}</a>`), null);
});

test('an attribute named like an object property is only data', () => {
  const root = readXml('<a __proto__="1" constructor="2"/>')!;
  assert.equal(root.attrs['constructor'], '2');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
