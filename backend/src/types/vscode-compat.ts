/**
 * VS Code Compatibility Types
 * Used to decouple backend logic from the 'vscode' module.
 */

export interface CancellationToken {
    readonly isCancellationRequested: boolean;
    readonly onCancellationRequested: (listener: (e: any) => any, thisArgs?: any, disposables?: any[]) => any;
}

export class CancellationTokenSource {
    private _token: CancellationToken;
    constructor() {
        this._token = {
            isCancellationRequested: false,
            onCancellationRequested: () => ({ dispose: () => { } })
        };
    }
    get token(): CancellationToken {
        return this._token;
    }
    cancel(): void {
        (this._token as any).isCancellationRequested = true;
    }
    dispose(): void {
        // No-op
    }
}

export interface ChatRequest {
    readonly prompt: string;
    readonly command?: string;
}

export interface ChatResponseStream {
    markdown(value: string): void;
    anchor?(uri: any, label: string): void;
    button?(button: any): void;
    progress?(message: string): void;
    reference?(uri: any): void;
}

export interface ChatResult {
    metadata?: any;
}
