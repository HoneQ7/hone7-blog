import { glob } from 'astro/loaders';
import { defineCollection, z } from 'astro:content';
import { problemIdSchema, problemSchema } from './lib/acm-schema';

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

const problems = defineCollection({
  loader: glob({
    pattern: '**/*.json',
    base: './src/content/problems',
    generateId: ({ data }) => problemIdSchema.parse(data.id)
  }),
  schema: problemSchema
});

export const collections = { blog, problems };
