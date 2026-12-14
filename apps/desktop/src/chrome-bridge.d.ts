/** Desktop capabilities that the connector can use without exposing a generic RPC or file API to Chrome. */
export interface ChromeBridgeOptions {
    readonly directory: string;
    readonly host: () => {
        readonly url: string;
        readonly cookie: string;
    } | undefined;
    readonly chooseDirectory: () => Promise<string | undefined>;
    readonly chooseSource: (directory: string) => Promise<string | undefined>;
    readonly send?: typeof fetch;
}
/**
 * Start the explicitly enabled Chrome connector. Its discovery file contains an ephemeral bearer token.
 * @param options - desktop-owned RPC transport, picker callbacks and connector directory.
 * @returns asynchronous teardown, or undefined if no connector registration exists.
 */
export declare function startChromeBridge(options: ChromeBridgeOptions): Promise<(() => Promise<void>) | undefined>;
//# sourceMappingURL=chrome-bridge.d.ts.map