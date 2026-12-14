// Shared JSON Schema definitions used by both the MCP tool surface
// (src/mcp-server.js `outputSchema`) and the OpenAPI document
// (src/lib/openapi.js). Keeping these in one module means the HTTP and MCP
// surfaces describe the same shapes instead of drifting apart.
import { ARTIFACT_FORMATS, ARTIFACT_TYPES, REVIEW_STATUSES, VISIBILITY_VALUES } from "./storage.js";

export const provenanceInputSchema = {
  type: "object",
  description: "Self-reported authoring tool, model provider and exact model ID. Do not guess unknown values. User identity and provenance source are assigned by the server.",
  additionalProperties: false,
  properties: {
    tool: { type: "string", maxLength: 200, examples: ["claude-code", "codex", "cursor"] },
    provider: { type: "string", maxLength: 200 },
    model: { type: "string", maxLength: 200 }
  }
};

export const provenanceSchema = {
  type: "object",
  properties: {
    tool: { type: ["string", "null"] },
    provider: { type: ["string", "null"] },
    model: { type: ["string", "null"] },
    userId: { type: ["string", "null"] },
    source: { type: "string", enum: ["legacy", "mcp-client", "self-reported", "unknown"] },
    rawSourceAgent: { type: ["string", "null"] },
    toolSource: { type: "string" },
    modelSource: { type: "string" }
  }
};

export const collectionSchema = {
  type: "object",
  properties: {
    description: { type: "string", maxLength: 50000, description: "Markdown introduction." },
    sections: {
      type: "array", maxItems: 50,
      items: {
        type: "object",
        properties: {
          id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,80}$" },
          title: { type: "string", minLength: 1, maxLength: 200 },
          items: {
            type: "array", maxItems: 200,
            items: {
              type: "object",
              properties: {
                artifactId: { type: "string" },
                version: { oneOf: [{ const: "latest" }, { type: "integer", minimum: 1 }], default: "latest" },
                display: { type: "string", enum: ["inline", "card"], default: "card" }
              },
              required: ["artifactId"]
            }
          }
        },
        required: ["id", "title", "items"]
      }
    }
  },
  required: ["sections"]
};

export const explainerSchema = {
  type: "object", additionalProperties: false,
  description: "Declarative interactive explanation. Source labels are author declarations, not verified facts. No executable code. At most 200 items across all blocks.",
  properties: {
    schemaVersion: { const: 1 }, goal: { type: "string", minLength: 1, maxLength: 500 },
    summary: { type: "string", maxLength: 5000 }, limitations: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 1000 } },
    blocks: { type: "array", minItems: 1, maxItems: 20, items: {
      type: "object", additionalProperties: false,
      properties: {
        id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,80}$" }, title: { type: "string", minLength: 1, maxLength: 200 },
        type: { enum: ["steps", "compare", "diagram", "scenarios"] },
        items: { type: "array", minItems: 1, maxItems: 40, items: {
          type: "object", additionalProperties: false,
          properties: {
            id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,80}$" }, label: { type: "string", minLength: 1, maxLength: 200 },
            explanation: { type: "string", minLength: 1, maxLength: 10000 }, basis: { enum: ["source", "interpretation", "assumption"] },
            citation: { type: "string", minLength: 1, maxLength: 1000, description: "Plain-text source section, figure or line reference; required when basis is source." },
            value: { type: "number", description: "Only for scenarios; finite, strictly increasing in item order." }
          }, required: ["id", "label", "explanation", "basis"],
          allOf: [{ if: { properties: { basis: { const: "source" } } }, then: { required: ["citation"] } }]
        } },
        connections: { type: "array", maxItems: 100, description: "Diagram only. Endpoints reference distinct item IDs in this block; no duplicate pairs.", items: { type: "object", additionalProperties: false, properties: { from: { type: "string" }, to: { type: "string" }, label: { type: "string", maxLength: 200 } }, required: ["from", "to"] } },
        diagram: { type: "object", additionalProperties: false, description: "Diagram only. Author-selected entry point and visual direction; connections define selectable paths, never inferred execution order.", properties: { direction: { enum: ["LR", "TB"] }, start: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,80}$", description: "Existing item ID in this block." } }, required: ["direction", "start"] },
        parameter: { type: "object", additionalProperties: false, description: "Required for scenarios only. Samples are discrete, never interpolated.", properties: { label: { type: "string", minLength: 1, maxLength: 200 }, unit: { type: "string", maxLength: 40 } }, required: ["label"] }
      }, required: ["id", "title", "type", "items"],
      allOf: [{ if: { properties: { type: { const: "scenarios" } } }, then: { required: ["parameter"], properties: { items: { minItems: 2, items: { required: ["value"] } } } }, else: { not: { required: ["parameter"] }, properties: { items: { items: { not: { required: ["value"] } } } } } }, { if: { properties: { type: { const: "diagram" } } }, else: { allOf: [{ not: { required: ["connections"] } }, { not: { required: ["diagram"] } }] } }]
    } }
  }, required: ["schemaVersion", "goal", "blocks"]
};

export const artifactVersionSchema = {
  type: "object",
  description: "One immutable, append-only artifact version.",
  properties: {
    version: { type: "number", description: "1-based version number." },
    createdAt: { type: "string", format: "date-time" },
    format: { type: "string", enum: ARTIFACT_FORMATS },
    contentType: { type: "string" },
    path: { type: "string", description: "Storage-relative path of the version file." },
    sizeBytes: { type: "number" },
    sha256: { type: "string" },
    metadata: { type: "object" },
    provenance: provenanceSchema
  },
  required: ["version", "createdAt", "format", "sizeBytes"]
};

export const artifactSummarySchema = {
  type: "object",
  description: "Artifact metadata without content, as returned by list endpoints.",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    artifactType: { type: "string", enum: ARTIFACT_TYPES },
    schemaVersion: { type: "number" },
    sourceAgent: { type: "string" },
    createdBy: provenanceSchema,
    provenance: provenanceSchema,
    publisherId: { type: ["string", "null"] },
    publisherName: { type: ["string", "null"] },
    publisherUserId: { type: ["string", "null"] },
    visibility: { type: "string", enum: VISIBILITY_VALUES, description: "'team' is visible to any authenticated user; 'private' is visible only to the owner and admins. In private server mode, only the owner, admins, and shared users or teams can read an artifact. When a create request omits it, the administrator's default visibility applies ('team' unless configured)." },
    ownerUserId: { type: ["string", "null"] },
    reviewStatus: { type: "string", enum: REVIEW_STATUSES, description: "Set via POST /api/artifacts/{id}/review-status. Resets to 'pending' when a new version is appended after an 'approved' status." },
    tags: { type: "array", items: { type: "string" } },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
    archivedAt: { type: ["string", "null"], format: "date-time" },
    latestVersion: { type: "number" },
    versionCount: { type: "number" },
    format: { type: "string", enum: ARTIFACT_FORMATS },
    contentType: { type: "string" },
    sizeBytes: { type: "number" },
    url: { type: "string", format: "uri" },
    rawUrl: { type: "string", format: "uri" },
    searchSnippet: { type: "string" }
  },
  required: ["id", "title", "sourceAgent", "createdAt", "updatedAt", "latestVersion"]
};

export const artifactWithContentSchema = {
  type: "object",
  description: "Full artifact record including metadata, selected version, and its content.",
  allOf: [
    { $ref: "#/components/schemas/ArtifactSummary" },
    {
      type: "object",
      properties: {
        versions: {
          type: "array",
          items: { $ref: "#/components/schemas/ArtifactVersion" }
        },
        version: { $ref: "#/components/schemas/ArtifactVersion" },
        content: { type: "string" }
      },
      required: ["version"]
    }
  ]
};

export const auditEventSchema = {
  type: "object",
  description: "One recorded audit-log entry.",
  properties: {
    id: { type: "number" },
    createdAt: { type: "string", format: "date-time" },
    action: { type: "string" },
    artifactId: { type: ["string", "null"] },
    version: { type: ["number", "null"] },
    sourceAgent: { type: ["string", "null"] },
    actor: { type: ["string", "null"] },
    surface: { type: ["string", "null"] },
    metadata: { type: "object" }
  },
  required: ["id", "createdAt", "action"]
};

export const paginationSchema = {
  type: "object",
  properties: {
    total: { type: "number" },
    limit: { type: "number" },
    offset: { type: "number" },
    hasMore: { type: "boolean" },
    nextOffset: { type: ["number", "null"] },
    previousOffset: { type: ["number", "null"] }
  },
  required: ["total", "limit", "offset", "hasMore"]
};

export const artifactListPageSchema = {
  type: "object",
  description: "A page of artifact summaries with pagination metadata.",
  properties: {
    artifacts: {
      type: "array",
      items: { $ref: "#/components/schemas/ArtifactSummary" }
    },
    pagination: { $ref: "#/components/schemas/Pagination" },
    search: { type: "object" }
  },
  required: ["artifacts", "pagination"]
};

// Relation entries describe a directed link between two artifacts (added by
// the concurrent relations feature). Kept here so both HTTP and MCP surfaces
// share one shape once artifacty_link/artifacty_unlink and the
// /api/artifacts/{id}/relations routes land.
export const relationEntrySchema = {
  type: "object",
  description: "A directed relation between two artifacts.",
  properties: {
    id: { type: "string" },
    fromArtifactId: { type: "string" },
    toArtifactId: { type: "string" },
    relationType: { type: "string" },
    createdAt: { type: "string", format: "date-time" },
    createdBy: { type: ["string", "null"] },
    metadata: { type: "object" }
  },
  required: ["id", "fromArtifactId", "toArtifactId", "relationType", "createdAt"]
};

// A comment or review-thread reply (roadmap section 5). `anchor` is a
// format-specific rendering hint ({ line }, { path }, or { row }) and is not
// validated against the artifact's actual content.
export const commentEntrySchema = {
  type: "object",
  description: "A comment or reply on one artifact version. Threads are one level deep: parentId, when set, always points to a root comment.",
  properties: {
    id: { type: "string" },
    artifactId: { type: "string" },
    version: { type: "number" },
    parentId: { type: ["string", "null"] },
    authorUserId: { type: ["string", "null"] },
    authorLabel: { type: "string" },
    sourceAgent: { type: ["string", "null"] },
    body: { type: "string", description: "Markdown, rendered through the same sanitized pipeline as artifact content." },
    anchor: { type: ["object", "null"] },
    status: { type: "string", enum: ["open", "resolved"] },
    createdAt: { type: "string", format: "date-time" },
    resolvedAt: { type: ["string", "null"], format: "date-time" },
    resolvedBy: { type: ["string", "null"] },
    deletedAt: { type: ["string", "null"], format: "date-time" }
  },
  required: ["id", "artifactId", "version", "authorLabel", "body", "status", "createdAt"]
};

export const commentListSchema = {
  type: "object",
  properties: {
    comments: {
      type: "array",
      items: { $ref: "#/components/schemas/CommentEntry" }
    }
  },
  required: ["comments"]
};

// Structured diff entries vary in shape by `kind` (json path entries, CSV
// row/cell entries, line entries with word-level highlights, or bundle
// per-file entries). Kept intentionally loose (`type: "object"`) here since
// OpenAPI/JSON Schema oneOf across those shapes would be more noise than
// signal for a diff payload that is primarily consumed structurally by
// agents, not validated field-by-field.
export const structuredDiffSchema = {
  type: "object",
  description: "A structured diff between two artifact versions, keyed by format-specific strategy (JSON path, CSV row/cell, line, or bundle per-file).",
  properties: {
    kind: { type: "string", enum: ["json", "csv", "lines", "bundle"] },
    entries: { type: "array", items: { type: "object" } },
    truncated: { type: "boolean" },
    summary: {
      type: "object",
      properties: {
        added: { type: "number" },
        removed: { type: "number" },
        changed: { type: "number" }
      }
    }
  },
  required: ["kind", "entries", "truncated", "summary"]
};

export const diffResultSchema = {
  type: "object",
  description: "The diff between two versions of an artifact, in structured or line form.",
  properties: {
    id: { type: "string" },
    from: { type: "number" },
    to: { type: "number" },
    view: { type: "string", enum: ["structured", "lines"] },
    format: { type: "string" },
    diffRows: { type: "array", items: { type: "object" } },
    structuredDiff: structuredDiffSchema
  },
  required: ["id", "from", "to", "view"]
};

export const errorSchema = {
  type: "object",
  description: "Standard Artifacty error response.",
  properties: {
    error: { type: "string" },
    code: { type: "string" },
    details: { type: "object" }
  },
  required: ["error"]
};

export const auditEventListSchema = {
  type: "object",
  properties: {
    events: {
      type: "array",
      items: { $ref: "#/components/schemas/AuditEvent" }
    }
  },
  required: ["events"]
};

// Change-notification event (roadmap section 3). Shared by the SSE stream,
// the /api/events?since= JSON poll, artifacty_wait's tool result, and
// resources/updated notification payloads.
export const eventSchema = {
  type: "object",
  description: "A published change-notification event, derived from an audit-log row.",
  properties: {
    seq: { type: "number", description: "Monotonic replay position; pass as Last-Event-ID or ?since= to resume." },
    id: { type: "string" },
    type: {
      type: "string",
      enum: [
        "artifact.created",
        "artifact.updated",
        "artifact.archived",
        "artifact.restored",
        "artifact.relation.added",
        "artifact.comment.added",
        "artifact.review_status.changed",
        "artifact.version.repaired",
        "artifact.version.deleted"
      ]
    },
    createdAt: { type: "string", format: "date-time" },
    artifactId: { type: ["string", "null"] },
    version: { type: ["number", "null"] },
    actor: { type: ["string", "null"] },
    sourceAgent: { type: ["string", "null"] },
    surface: { type: ["string", "null"] },
    tags: { type: "array", items: { type: "string" } },
    artifactType: { type: ["string", "null"] }
  },
  required: ["id", "type", "createdAt"]
};

export const eventListSchema = {
  type: "object",
  properties: {
    events: {
      type: "array",
      items: { $ref: "#/components/schemas/Event" }
    },
    seq: { type: "number", description: "Highest seq returned; pass back as ?since= to continue polling." }
  },
  required: ["events"]
};

export const webhookSchema = {
  type: "object",
  description: "A registered outbound webhook. `secret` is present only in the create response.",
  properties: {
    id: { type: "string" },
    url: { type: "string", format: "uri" },
    eventTypes: { type: "array", items: { type: "string" } },
    filter: { type: "object" },
    ownerUserId: { type: ["string", "null"] },
    createdAt: { type: "string", format: "date-time" },
    disabledAt: { type: ["string", "null"] },
    lastDeliveryAt: { type: ["string", "null"] },
    lastStatus: { type: ["number", "null"] },
    failureCount: { type: "number" },
    secret: { type: "string", description: "Shown once, only in the create response." }
  },
  required: ["id", "url", "createdAt"]
};

export const webhookListSchema = {
  type: "object",
  properties: {
    webhooks: {
      type: "array",
      items: { $ref: "#/components/schemas/Webhook" }
    }
  },
  required: ["webhooks"]
};

export const retentionPolicySchema = {
  type: "object",
  description: "Declarative retention policy stored in `meta` under key `retention_policy`. See docs/roadmap-design.md section 9.",
  properties: {
    archiveAfterDays: {
      type: "object",
      properties: {
        default: { type: ["number", "null"], description: "Days of inactivity before an artifact is archived. null disables default archiving." },
        byType: {
          type: "object",
          description: "Per-artifactType override of archiveAfterDays.default, keyed by artifact type.",
          additionalProperties: { type: "number" }
        }
      },
      required: ["default", "byType"]
    },
    purgeArchivedAfterDays: { type: ["number", "null"], description: "Days an artifact stays archived before it is eligible for hard-delete." },
    auditRetentionDays: { type: ["number", "null"], description: "Days audit_log rows are kept, excluding exempt actions." },
    eventRetentionRows: { type: ["number", "null"], description: "Maximum number of events rows to retain; older rows beyond this count are pruned." },
    keepTags: { type: "array", items: { type: "string" }, description: "Artifacts carrying any of these tags are never auto-archived or purged." }
  },
  required: ["archiveAfterDays", "purgeArchivedAfterDays", "auditRetentionDays", "eventRetentionRows", "keepTags"]
};

export const retentionReportSchema = {
  type: "object",
  description: "Result of a retention sweep (dry-run or applied).",
  properties: {
    generatedAt: { type: "string", format: "date-time" },
    dryRun: { type: "boolean" },
    policy: { $ref: "#/components/schemas/RetentionPolicy" },
    archive: {
      type: "array",
      description: "Artifacts that would be (or were) archived.",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          reason: { type: "string" },
          artifactType: { type: "string" },
          ageDays: { type: "number" },
          thresholdDays: { type: "number" }
        }
      }
    },
    purge: {
      type: "array",
      description: "Archived artifacts that would be (or were) hard-deleted.",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          reason: { type: "string" },
          ageDays: { type: "number" },
          thresholdDays: { type: "number" }
        }
      }
    },
    archived: { type: "array", items: { type: "string" }, description: "IDs actually archived (empty on a dry run)." },
    purged: { type: "array", items: { type: "string" }, description: "IDs actually purged (empty on a dry run, or when purge is gated off)." },
    purgeSkipped: { type: "boolean", description: "True when purge candidates existed but ARTIFACTY_RETENTION_ALLOW_PURGE was not set." },
    auditRowsToDelete: { type: "number" },
    eventRowsToDelete: { type: "number" },
    auditRowsDeleted: { type: "number" },
    eventRowsDeleted: { type: "number" }
  },
  required: ["generatedAt", "dryRun", "policy", "archive", "purge"]
};

export const savedViewSchema = {
  type: "object",
  description: "A saved dashboard filter set (docs/roadmap-design.md section 8). In single-user mode (no users) views are global; in team mode a view belongs to its owner and can be marked shared to appear for everyone.",
  properties: {
    id: { type: "string" },
    ownerUserId: { type: ["string", "null"] },
    name: { type: "string" },
    filters: {
      type: "object",
      description: "Allowlisted list filters, e.g. { query, tag, sourceAgent, artifactType, publisher, createdAfter, createdBefore, reviewStatus, relatedTo, relation, includeArchived, mode }."
    },
    shared: { type: "boolean" },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" }
  },
  required: ["id", "name", "filters", "shared", "createdAt", "updatedAt"]
};

export const savedViewListSchema = {
  type: "object",
  properties: {
    views: {
      type: "array",
      items: { $ref: "#/components/schemas/SavedView" }
    }
  },
  required: ["views"]
};

export const categorySchema = {
  type: "object",
  properties: {
    id: { type: "string" }, name: { type: "string" },
    scope: { type: "string", enum: ["personal", "team"] },
    ownerUserId: { type: ["string", "null"] }, teamId: { type: ["string", "null"] }, teamName: { type: ["string", "null"] },
    createdAt: { type: "string", format: "date-time" }, updatedAt: { type: "string", format: "date-time" },
    artifactCount: { type: "integer", description: "Count of artifacts readable by the requesting user." },
    containsArtifact: { type: "boolean", description: "Present when artifactId is supplied." }
  },
  required: ["id", "name", "scope", "artifactCount"]
};

const sharePermissionSchema = { type: "string", enum: ["read", "comment", "edit"] };

// Shares of one artifact, as GET/PUT/PATCH /api/artifacts/{id}/sharing return them.
export const artifactSharingSchema = {
  type: "object",
  properties: {
    userIds: { type: "array", items: { type: "string" } },
    teamIds: { type: "array", items: { type: "string" } },
    userPermissions: { type: "object", additionalProperties: sharePermissionSchema, description: "Permission for each shared user ID." },
    teamPermissions: { type: "object", additionalProperties: sharePermissionSchema, description: "Permission for each shared team ID." }
  },
  required: ["userIds", "teamIds", "userPermissions", "teamPermissions"]
};
artifactSharingSchema.properties.visibility = { type: "string", enum: ["private"], description: "Present after makePrivate: the artifact's new visibility." };
artifactSharingSchema.properties.previousVisibility = { type: "string", enum: ["private", "team", "public"], description: "Present after makePrivate." };
artifactSharingSchema.properties.removed = {
  type: "object",
  description: "Present after makePrivate: the user and team shares that were removed.",
  properties: { userIds: { type: "array", items: { type: "string" } }, teamIds: { type: "array", items: { type: "string" } } },
  required: ["userIds", "teamIds"]
};

// The automatic team shares a create applied (POST /api/artifacts,
// POST /api/import, and the MCP create tools).
export const createSharingSchema = {
  type: "object",
  description: "Automatic team shares applied when the artifact was created. Empty when autoShare was false or no automatic sharing is configured.",
  properties: {
    autoShared: {
      type: "array",
      items: {
        type: "object",
        properties: { teamId: { type: "string" }, teamName: { type: "string" }, permission: sharePermissionSchema },
        required: ["teamId", "teamName", "permission"]
      }
    }
  },
  required: ["autoShared"]
};

export const schemas = {
  ArtifactSharing: artifactSharingSchema,
  CreateSharing: createSharingSchema,
  Explainer: explainerSchema,
  Category: categorySchema,
  CategoryList: { type: "object", properties: { categories: { type: "array", items: categorySchema }, preferences: { type: "object", description: "The session user's category preferences. Present on GET /api/categories.", properties: { categoryDragDefault: { type: "string", enum: ["move", "copy"] } }, required: ["categoryDragDefault"] } }, required: ["categories"] },
  CategoryArtifactPage: {
    type: "object",
    properties: {
      artifacts: { type: "array", items: { type: "object", properties: {
        id: { type: "string" }, title: { type: "string" }, artifactType: { type: "string" }, format: { type: "string" },
        updatedAt: { type: "string", format: "date-time" }, tags: { type: "array", items: { type: "string" } }, archived: { type: "boolean" },
        categoryIds: { type: "array", items: { type: "string" }, description: "IDs of the caller's accessible categories that contain the artifact." }
      }, required: ["id", "title", "categoryIds"] } },
      offset: { type: "integer" }, limit: { type: "integer" }, total: { type: "integer" }, hasMore: { type: "boolean" }
    },
    required: ["artifacts", "offset", "limit", "total", "hasMore"]
  },
  CategoryMembershipResult: {
    type: "object",
    properties: {
      dryRun: { type: "boolean" },
      results: { type: "array", items: { type: "object", properties: {
        categoryId: { type: "string" }, categoryName: { type: "string" }, scope: { type: "string", enum: ["personal", "team"] }, teamId: { type: ["string", "null"] },
        artifactId: { type: "string" }, present: { type: "boolean" }, wasPresent: { type: "boolean" }, changed: { type: "boolean" }
      }, required: ["categoryId", "artifactId", "present", "wasPresent", "changed"] } },
      changedCount: { type: "integer" },
      undo: { type: "array", description: "Changes that reverse this batch.", items: { type: "object", properties: { categoryId: { type: "string" }, artifactId: { type: "string" }, present: { type: "boolean" } }, required: ["categoryId", "artifactId", "present"] } }
    },
    required: ["dryRun", "results", "changedCount", "undo"]
  },
  CategoryTeams: { type: "object", properties: { teams: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] } } }, required: ["teams"] },

  Provenance: provenanceSchema,
  ProvenanceInput: provenanceInputSchema,
  Collection: collectionSchema,
  ArtifactVersion: artifactVersionSchema,
  ArtifactSummary: artifactSummarySchema,
  ArtifactWithContent: artifactWithContentSchema,
  AuditEvent: auditEventSchema,
  AuditEventList: auditEventListSchema,
  Pagination: paginationSchema,
  ArtifactListPage: artifactListPageSchema,
  RelationEntry: relationEntrySchema,
  CommentEntry: commentEntrySchema,
  CommentList: commentListSchema,
  StructuredDiff: structuredDiffSchema,
  DiffResult: diffResultSchema,
  Event: eventSchema,
  EventList: eventListSchema,
  Webhook: webhookSchema,
  WebhookList: webhookListSchema,
  RetentionPolicy: retentionPolicySchema,
  RetentionReport: retentionReportSchema,
  SavedView: savedViewSchema,
  SavedViewList: savedViewListSchema,
  Error: errorSchema
};

// Inline (non-$ref) copies for embedding directly into MCP tool
// `outputSchema` documents, which are plain JSON Schema without an
// OpenAPI-style `#/components/schemas` registry to resolve against.
export function inlineSchema(name) {
  return resolveRefs(schemas[name]);
}

function resolveRefs(node, seen = new Set()) {
  if (Array.isArray(node)) {
    return node.map((item) => resolveRefs(item, seen));
  }
  if (node && typeof node === "object") {
    if (typeof node.$ref === "string") {
      const match = /^#\/components\/schemas\/(.+)$/.exec(node.$ref);
      if (match && schemas[match[1]] && !seen.has(match[1])) {
        const nextSeen = new Set(seen).add(match[1]);
        return resolveRefs(schemas[match[1]], nextSeen);
      }
      return { type: "object" };
    }
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      out[key] = resolveRefs(value, seen);
    }
    return out;
  }
  return node;
}
