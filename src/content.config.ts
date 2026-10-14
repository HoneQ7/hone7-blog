import { glob } from 'astro/loaders';
import { defineCollection, z } from 'astro:content';
import { problemIdSchema, problemDocumentSchema, resourceSidecarSchema } from './lib/acm-schema';
import { assertResourceSidecarPath } from './lib/acm-resources';

const blog = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/blog' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    tags: z.array(z.string()),
    draft: z.boolean().default(false),
    featured: z.boolean().default(false)
  })
});

// Rebuild each ACM store so deleting its final JSON cannot leave a cached entry.
function freshAcmGlob(options: Parameters<typeof glob>[0], name: string) {
  const loader = glob(options);
  return { ...loader, name, load: async (context: Parameters<typeof loader.load>[0]) => {
    context.store.clear();
    await loader.load(context);
  } };
}

const problems = defineCollection({
  loader: freshAcmGlob({
    pattern: '**/*.json',
    base: './src/content/problems',
    generateId: ({ data }) => problemIdSchema.parse(data.id)
  }, 'acm-problems'),
  schema: problemDocumentSchema
});

const sidecarGlob = freshAcmGlob({
  pattern: '**/*.json', base: './src/content/problem-resources',
  generateId: ({ entry, data }) => assertResourceSidecarPath(resourceSidecarSchema.parse(data), entry)
}, 'acm-resource-sidecars');
const problemResources = defineCollection({
  loader: sidecarGlob,
  schema: resourceSidecarSchema
});

export const collections = { blog, problems, problemResources };
