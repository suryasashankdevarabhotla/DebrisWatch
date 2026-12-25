import { afterEach, describe, expect, it, vi } from "vitest";
import { CHAT_WAIT_MS, quickAnswer, sendAIChatStream } from "../src/engine/aiClient";
import type { AISelectedSatelliteContext } from "../src/types/ai";

function input() {
  return {
    message: "What is space debris?", language: "en" as const, selectedSatellite: null,
    activeAlert: null, history: [], attachment: null, catalogRows: [],
    signal: new AbortController().signal, onChunk: vi.fn(),
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("BRUNO response timing", () => {
  it("answers simple questions from the selected object without making up missing metrics", () => {
    const sat = {object_name: "Example", altitude_km: 377.24} as AISelectedSatelliteContext;
    expect(quickAnswer("What's its altitude?", "en", sat, 10)).toContain("377.2 km");
    expect(quickAnswer("What is its speed?", "en", sat, 10)).toBeNull();
    expect(quickAnswer("Whats its collision risk?", "en", sat, 10)).toBeNull();
  });
  it("bounds a stalled connection without issuing a globe command", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", (_url:string, init:RequestInit) => {
      signal = init.signal!;
      return new Promise(() => {});
    });
    const request = sendAIChatStream({...input(),message:"Take me to Kakinada"});
    await vi.advanceTimersByTimeAsync(CHAT_WAIT_MS);
    expect(CHAT_WAIT_MS).toBeLessThan(4000);
    expect(signal!.aborted).toBe(true);
    expect(await request).toMatchObject({status:"provider_error",commands:[],provenance_tags:["unavailable"]});
  });
  it("uses a single deadline for fetching headers and reading the body", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => {
      await new Promise(resolve => setTimeout(resolve, 1500));
      return new Response(new ReadableStream());
    });
    const request = sendAIChatStream(input());
    await vi.advanceTimersByTimeAsync(CHAT_WAIT_MS);
    expect((await request).status).toBe("provider_error");
  });
  it("returns the completed event even if the connection remains open", async () => {
    const events = 'event: chunk\r\ndata: {"text":"Hello"}\r\n\r\nevent: complete\r\ndata: {"reply":"Hello","commands":[]}\r\n\r\n';
    const cancel = vi.fn();
    vi.stubGlobal("fetch",async()=>new Response(new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode(events)); }, cancel,
    })));
    const options = input();
    expect((await sendAIChatStream(options)).reply).toBe("Hello");
    expect(options.onChunk).toHaveBeenCalledWith("Hello");
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("keeps manual cancellation separate from timeout and ignores all late chunks", async () => {
    const ac = new AbortController();
    const opts = {...input(), signal:ac.signal};
    let emit!: () => void;
    vi.stubGlobal("fetch",async()=>new Response(new ReadableStream({
      start(c) { emit = () => c.enqueue(new TextEncoder().encode('event: chunk\ndata: {"text":"late"}\n\n')); }
    })));
    const result = sendAIChatStream(opts);
    ac.abort();
    await expect(result).rejects.toMatchObject({name:"AbortError"});
    emit();
    await Promise.resolve();
    expect(opts.onChunk).not.toHaveBeenCalled();
  });
});
