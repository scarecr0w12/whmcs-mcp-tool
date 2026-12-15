import type { z } from 'zod';

/** Catalog strings and examples are public, synthetic and never authorization inputs. */
export interface Entry {
    title: string;
    description: string;
    scoped?: string;
    fields: Record<string, string>;
    example: Record<string, unknown>;
    response: Record<string, unknown>;
    output?: z.ZodType;
}
