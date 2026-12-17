import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const read=code=>JSON.parse(readFileSync(new URL(`../public/locales/${code}.json`,import.meta.url),'utf8'));
const languages=['en','es','es_alt','fr','fr_alt','de','it','nl','ru','ja','ko','zh','zh_alt'];
describe('shipped translations',()=>{
  const reference=read('en');
  for(const language of languages)it(`${language} covers the full UI and preserves placeholders`,()=>{
    const dictionary=read(language);expect(Object.keys(dictionary).sort()).toEqual(Object.keys(reference).sort());
    for(const[key,value]of Object.entries(dictionary)){
      expect(value.trim(),key).not.toBe('');
      expect(value.match(/\{\w+\}|%s/g)?.sort()||[],key).toEqual(key.match(/\{\w+\}|%s/g)?.sort()||[]);
    }
  });
});
