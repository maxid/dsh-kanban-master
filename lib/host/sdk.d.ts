/** The ledger file's parent: the DSH user home (DSH_HOME overrides). */
export declare function dshHomePath(...segments: string[]): string;
/** Identity brand — runtime no-op, exactly like the SDK's MessageId(). */
export declare function MessageId(id: string): string;
/** Author-facing scalar spec. */
interface ScalarSpec {
    readonly type: 'string' | 'number' | 'integer' | 'boolean' | 'null';
    readonly description?: string;
    readonly enum?: readonly unknown[];
    readonly const?: unknown;
}
/** Author-facing object spec (additionalProperties is mandatory). */
interface ObjectSpec {
    readonly type: 'object';
    readonly additionalProperties: boolean;
    readonly description?: string;
    readonly properties?: Readonly<Record<string, ValueSpec>>;
}
/** Author-facing value spec. */
type ValueSpec = ScalarSpec | ObjectSpec | {
    readonly type: 'json';
} | {
    readonly type: 'array';
    readonly items?: ValueSpec;
    readonly description?: string;
};
/** Author-facing parameter entry (a value spec plus top-level required). */
type ParameterSpec = ValueSpec & {
    readonly required?: boolean;
};
/** Raw JSON-Schema subset node. */
type RawSchema = Record<string, unknown>;
/** Options shape we consume (a structural subset of the SDK's defineTool). */
export interface DefineToolOptions<A, V> {
    readonly name: string;
    readonly description: string;
    readonly parameters: Readonly<Record<string, ParameterSpec>>;
    readonly output: {
        readonly schema: {
            readonly type: 'json';
        };
        render(args: A, value: V): Array<{
            type: 'text';
            text: string;
        }>;
    };
    execute(args: A, exec: unknown): Promise<V>;
}
/** A registry-ready tool definition (structure-compatible with the SDK's). */
export interface ToolDefinition<A = unknown, V = unknown> {
    readonly name: string;
    readonly description: string;
    readonly parameters: RawSchema;
    readonly output: {
        readonly schema: RawSchema;
        render(args: A, value: V): Array<{
            type: 'text';
            text: string;
        }>;
    };
    execute(args: A, exec: unknown): Promise<V>;
}
/**
 * Define a first-party tool: compile the parameter spec, pre-validate
 * arguments (message format matches the SDK's ToolArgsError), and pass
 * through the execution.
 */
export declare function defineTool<A extends Record<string, unknown>, V>(options: DefineToolOptions<A, V>): ToolDefinition<A, V>;
export {};
