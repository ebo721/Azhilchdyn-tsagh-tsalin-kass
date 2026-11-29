---
name: Request validation Zod version
description: Custom API validation must use the same Zod entry point as generated request schemas.
---

Use the root `zod` entry point for custom request-validation errors alongside
the generated schemas, rather than mixing in the bundled `zod/v4`.

**Why:** The bundled v4 ZodError in the current v3 package did not satisfy the
API error handler's `instanceof Error` check. A valid validation rejection
therefore became HTTP 500 instead of HTTP 400.

**How to apply:** Keep generated and custom validation on the same runtime major.
When changing that major or the API error boundary, test an actual rejected
HTTP request, not only a unit assertion that an error was thrown.
