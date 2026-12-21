/**
 * Observation LLM adapter: turns a DSH session into a Task v3 proposal through
 * the host's native `llm.stream` service. Degrades to `undefined` (rules
 * fallback) whenever the service, model selection, or a valid JSON reply is
 * missing — it never throws to the scan loop.
 */
import { type ObservedSession, type ObservationProposal } from "./observation.js";
export interface LlmStreamChunk {
    type?: string;
    text?: string;
    reason?: {
        kind?: string;
    };
}
export interface LlmStreamRequest {
    provider: string;
    model: string;
    system: string;
    messages: Array<{
        role: "user";
        content: Array<{
            type: "text";
            text: string;
        }>;
    }>;
    maxTokens: number;
    signal: AbortSignal;
}
export interface LlmStreamLike {
    stream(options: LlmStreamRequest): AsyncIterable<LlmStreamChunk> | Promise<AsyncIterable<LlmStreamChunk>>;
}
export interface ObservationLlmOptions {
    llm: () => LlmStreamLike | undefined;
    /** Unified settings model string, "provider/model". */
    model: () => string | undefined;
    maxTokens?: number;
    timeoutMs?: number;
}
export declare function sessionDigest(session: ObservedSession): string;
export declare function createObservationLlm(options: ObservationLlmOptions): (session: ObservedSession, signal?: AbortSignal) => Promise<ObservationProposal | undefined>;
