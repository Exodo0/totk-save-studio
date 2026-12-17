import { describe, it, expect, afterEach, vi } from 'vitest';
import { escapeHtml, formatPlaytime, formatSaveDate, matchesFilter, equalBytes } from '../src/utils.js';
import { EditorChannel } from '../src/editor-channel.js';

describe('save summaries', () => {
  it('formats actual units and unknown values', () => {
    expect(formatPlaytime(44730)).toBe('12 h 25 m');
    expect(formatPlaytime(0)).toBe('0 h 00 m');
    expect(formatPlaytime(null)).toBe('—');
    expect(formatSaveDate(null, 0)).toBe('—');
  });
  it('escapes untrusted directory names in cards', () => { expect(escapeHtml('<img onerror="x">&')).toBe('&lt;img onerror=&quot;x&quot;&gt;&amp;'); });
  it('does not misclassify missing caption metadata', () => {
    const slot={caption:{}};expect(matchesFilter(slot,'auto')).toBe(false);expect(matchesFilter(slot,'manual')).toBe(false);expect(matchesFilter(slot,'all')).toBe(true);
  });
  it('detects an unchanged buffer', () => { expect(equalBytes([1,2],[1,2])).toBe(true);expect(equalBytes([1,2],[1,3])).toBe(false); });
});

describe('editor message boundary', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
  function setup() {
    vi.stubGlobal('location',{origin:'http://localhost'});
    const target={postMessage:vi.fn()};const channel=new EditorChannel(()=>({contentWindow:target}));channel.session='test';
    const event=(data,overrides={})=>({source:target,origin:'http://localhost',data:{channel:'totk-editor',session:'test',...data},...overrides});
    return {channel,target,event};
  }
  it('rejects other origins, frames and stale sessions', () => {
    const {channel,event}=setup();expect(channel.accept(event({type:'dirty'},{origin:'https://evil.test'}))).toBe(null);
    expect(channel.accept(event({type:'dirty'},{source:{}}))).toBe(null);
    expect(channel.accept(event({type:'dirty',session:'old'}))).toBe(null);
  });
  it('returns the serialized bytes for the correct request', async () => {
    const {channel,target,event}=setup();const result=channel.serialize();const request=target.postMessage.mock.calls[0][0];
    channel.accept(event({type:'serialized',requestId:request.requestId,bytes:[1,2,3]}));expect(await result).toEqual([1,2,3]);
  });
  it('propagates serialization errors without writing', async () => {
    const {channel,target,event}=setup();const result=channel.serialize();const request=target.postMessage.mock.calls[0][0];
    channel.accept(event({type:'error',requestId:request.requestId,message:'invalid'}));await expect(result).rejects.toThrow('invalid');
  });
  it('cleans pending requests when switching slots', async () => {
    const {channel}=setup();const result=channel.serialize();channel.dispose();await expect(result).rejects.toThrow('The save was closed');expect(channel.pending.size).toBe(0);
  });
  it('authenticates native WebKit messages with a per-frame token', () => {
    const {channel,event}=setup();
    vi.stubGlobal('location',{origin:'tauri://localhost',protocol:'tauri:'});
    channel.token='fresh-frame-token';
    const native=(token)=>event({type:'ready',token},{source:null,origin:'tauri://localhost'});
    expect(channel.accept(native('stale-token'))).toBe(null);
    expect(channel.accept(native('fresh-frame-token'))?.type).toBe('ready');
    expect(channel.accept(event({type:'ready',token:'fresh-frame-token'},{source:null,origin:'https://evil.test'}))).toBe(null);
  });
});
