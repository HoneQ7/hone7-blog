import { z } from 'astro/zod';
import { isHttpUrl, parseResourcePath, resolveProblemResourceUrl } from './acm-paths.ts';

const segmentPattern = '[a-z0-9]+(?:-[a-z0-9]+)*';
export const segmentSchema = z.string().regex(new RegExp(`^${segmentPattern}$`))
  .refine((value) => value === value.trim(), 'Segments must not contain surrounding whitespace.');
export const problemIdSchema = z.string().regex(
  new RegExp(`^${segmentPattern}/${segmentPattern}/${segmentPattern}$`),
  'Problem ID must be <platform>/<contest>/<problem> using valid segments.'
).refine((value) => value === value.trim(), 'Problem IDs must not contain surrounding whitespace.');
export const httpUrlSchema = z.string().refine(isHttpUrl, 'Expected an absolute HTTP/HTTPS URL.');
const labelSchema = z.string().min(1).refine((value) => value === value.trim(), 'Remove surrounding whitespace.');

export type RelationEndpoint =
  | { kind: 'problem'; id: string }
  | { kind: 'resource'; id: string }
  | { kind: 'tag'; id: string };

export function parseRelationEndpoint(value: string): RelationEndpoint {
  const separator = value.indexOf(':');
  const kind = value.slice(0, separator);
  const id = value.slice(separator + 1);
  if (separator > 0) {
    if (kind === 'problem' && problemIdSchema.safeParse(id).success) return { kind, id };
    if (kind === 'resource' && segmentSchema.safeParse(id).success) return { kind, id };
    if (kind === 'tag' && labelSchema.safeParse(id).success) return { kind, id };
  }
  throw new Error('Expected problem:<platform>/<contest>/<problem>, resource:<id>, or tag:<name>.');
}

const endpointSchema = z.string().superRefine((value, context) => {
  try {
    parseRelationEndpoint(value);
  } catch (error) {
    context.addIssue({ code: 'custom', message: error instanceof Error ? error.message : String(error) });
  }
});

export const resourceSchema = z.object({
  id: segmentSchema,
  type: z.enum(['visualization', 'explanation', 'code', 'debug', 'note', 'proof', 'article', 'other']),
  title: labelSchema,
  path: z.string().superRefine((value, context) => {
    try {
      parseResourcePath(value);
    } catch (error) {
      context.addIssue({ code: 'custom', message: error instanceof Error ? error.message : String(error) });
    }
  }),
  description: z.string(),
  format: z.enum(['html', 'source', 'markdown', 'pdf', 'link', 'other']).optional(),
  display: z.enum(['link', 'iframe', 'download']).default('link')
}).strict();

export const relationSchema = z.object({
  from: endpointSchema,
  to: endpointSchema,
  type: z.enum(['explains', 'supports', 'implements', 'debugs', 'uses', 'related', 'prerequisite'])
}).strict();

export const difficultySchema = z.object({
  system: labelSchema,
  label: labelSchema,
  value: z.number().optional()
}).strict().nullable();

// File-level parsing defers ONLY resource endpoint existence until sidecars are merged.
const createProblemSchema = (checkResourceReferences: boolean) => z.object({
  id: problemIdSchema,
  platform: segmentSchema,
  contest: z.object({ id: segmentSchema, name: labelSchema, url: httpUrlSchema }).strict(),
  problem: z.object({ id: segmentSchema, title: labelSchema, url: httpUrlSchema }).strict(),
  status: z.enum(['todo', 'in-progress', 'solved', 'reviewed']),
  difficulty: difficultySchema,
  tags: z.array(labelSchema).default([]),
  resources: z.array(resourceSchema).default([]),
  relations: z.array(relationSchema).default([]),
  draft: z.boolean().default(false)
}).strict().superRefine((problem, context) => {
  const expectedId = `${problem.platform}/${problem.contest.id}/${problem.problem.id}`;
  if (problem.id !== expectedId) {
    context.addIssue({ code: 'custom', path: ['id'], message: `Expected ID ${expectedId}.` });
  }

  const resourceIds = new Set<string>();
  problem.resources.forEach((resource, index) => {
    if (resourceIds.has(resource.id)) {
      context.addIssue({ code: 'custom', path: ['resources', index, 'id'], message: `Duplicate resource ID ${resource.id}.` });
    }
    resourceIds.add(resource.id);
    try {
      resolveProblemResourceUrl(problem, resource);
    } catch (error) {
      context.addIssue({ code: 'custom', path: ['resources', index, 'path'], message: error instanceof Error ? error.message : String(error) });
    }
  });

  const tags = new Set<string>();
  problem.tags.forEach((tag, index) => {
    if (tags.has(tag)) context.addIssue({ code: 'custom', path: ['tags', index], message: `Duplicate tag ${tag}.` });
    tags.add(tag);
  });

  const relations = new Set<string>();
  problem.relations.forEach((relation, index) => {
    const key = JSON.stringify([relation.from, relation.to, relation.type]);
    if (relations.has(key)) {
      context.addIssue({ code: 'custom', path: ['relations', index], message: 'Duplicate relation (from, to, type).' });
    }
    relations.add(key);
    for (const field of ['from', 'to'] as const) {
      let endpoint: RelationEndpoint;
      try {
        endpoint = parseRelationEndpoint(relation[field]);
      } catch {
        continue; // The endpoint schema already supplies the syntax error.
      }
      if (checkResourceReferences && endpoint.kind === 'resource' && !resourceIds.has(endpoint.id)) {
        context.addIssue({ code: 'custom', path: ['relations', index, field], message: `Unknown resource ${endpoint.id} in this problem.` });
      }
      if (endpoint.kind === 'tag' && !tags.has(endpoint.id)) {
        context.addIssue({ code: 'custom', path: ['relations', index, field], message: `Unknown tag ${endpoint.id} in this problem.` });
      }
    }
  });
});

export const problemDocumentSchema = createProblemSchema(false);
export const problemSchema = createProblemSchema(true);

export const resourceSidecarSchema = z.object({
  problemId: problemIdSchema,
  resource: resourceSchema
}).strict();
export type ResourceSidecar = z.infer<typeof resourceSidecarSchema>;

export type ProblemMetadata = z.infer<typeof problemSchema>;
export type ProblemResource = z.infer<typeof resourceSchema>;
export type ProblemRelation = z.infer<typeof relationSchema>;
export type ProblemDifficulty = z.infer<typeof difficultySchema>;
