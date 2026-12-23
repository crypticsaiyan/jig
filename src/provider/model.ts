import { z } from "zod";

const PROVIDER_URL = "https://openrouter.ai/api/v1/models";

const catalogEntry = z.object({
  id: z.string().regex(/^[\w@.-]+\/[\w@.+:-]+$/),
  name: z.string().optional(),
  context_length: z.number().int().nullable().optional(),
  supported_parameters: z.array(z.string()).optional(),
  pricing: z.object({ prompt: z.string(), completion: z.string() }).optional(),
});

export type CatalogModel = z.infer<typeof catalogEntry>;

let catalog: Promise<CatalogModel[]> | undefined;

export function listModels(): Promise<CatalogModel[]> {
  return (catalog ??= fetch(PROVIDER_URL, {
    signal: AbortSignal.timeout(10_000),
  })
    .then(async (response) => {
      if (!response.ok)
        throw new Error(`OpenRouter returned HTTP ${response.status}`);
      const { data } = z
        .object({ data: z.array(z.unknown()) })
        .parse(await response.json());
      return data.flatMap((entry) => {
        const model = catalogEntry.safeParse(entry);
        return model.success ? [model.data] : [];
      });
    })
    .catch((error: unknown) => {
      catalog = undefined;
      throw error;
    }));
}

// OpenRouter's public model list
export async function getContextWindow(
  model: string,
  fallback: number,
  backup?: string,
): Promise<number> {
  try {
    const models = await listModels();
    const window = (id: string) => {
      const length = models.find((model) => model.id === id)?.context_length;
      return length && length > 0 ? length : fallback;
    };
    return backup ? Math.min(window(model), window(backup)) : window(model);
  } catch {
    return fallback; // offline or timeout
  }
}
