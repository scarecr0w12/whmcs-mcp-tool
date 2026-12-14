import type { z } from 'zod';

// Third-party JSON is decoded at the API boundary. Never return this bag directly to MCP.
export type Params = Record<string, any>;

/** Only static, reviewed error text can be surfaced to MCP clients. */
export class UserError extends Error {}
export class UnknownOutcome extends UserError {
    constructor() {
        super('Write outcome unknown. Reconcile the target and transaction in WHMCS before any new attempt.');
    }
}

export interface Context {
    read: (action: string, params?: Params) => Promise<Params>;
    dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
    compliance: 'full' | 'editable' | 'editable-no-notes';
    timezone: string;
}

export interface Tool {
    name: string;
    action: string;
    description: string;
    input: z.ZodType;
    write?: boolean;
    sensitive?: boolean;
    /** All supporting reads must be declared and permitted, including preflight and reconciliation. */
    depends?: string[];
    prepare?: (input: Params, context: Context) => Params | Promise<Params>;
    /** Composite reads must return a minimal, safe object, never a raw upstream payload. */
    execute?: (input: Params, context: Context) => Promise<Params>;
    verify?: (result: Params, input: Params, context: Context) => Promise<void>;
}
