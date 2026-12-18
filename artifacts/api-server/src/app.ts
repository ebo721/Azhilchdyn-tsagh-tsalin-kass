import express, { type ErrorRequestHandler, type Express } from "express";
import type { IncomingMessage, ServerResponse } from "node:http";
import cors from "cors";
import * as pinoHttpModule from "pino-http";
import type { HttpLogger } from "pino-http";
import router from "./routes/index.js";
import { logger } from "./lib/logger.js";
import { PayrollConfigurationError } from "./lib/shift-insurance.js";
import { PayrollBalancesNotReadyError } from "./lib/payroll-balance-store.js";
import { PayrollSnapshotMissingError } from "./lib/payroll-attendance-snapshot.js";
import { PayrollClosureConflict } from "./lib/payroll-month-close.js";
import { PayrollOpeningConflict } from "./lib/payroll-opening.js";
import { InternalTransferError } from "./lib/bank-internal-transfer.js";

type PinoHttpFactory = (options?: Record<string, unknown>) => HttpLogger;

const createPinoHttp = (
  typeof pinoHttpModule.pinoHttp === "function"
    ? pinoHttpModule.pinoHttp
    : typeof pinoHttpModule.default === "function"
      ? pinoHttpModule.default
      : pinoHttpModule
) as unknown as PinoHttpFactory;

const app: Express = express();

app.use(
  createPinoHttp({
    logger,
    serializers: {
      req(req: IncomingMessage) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res: ServerResponse) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
// Keep the general JSON limit small; only the bounded XLSX import needs base64 payloads.
app.use("/api/employees/insurance-import", express.json({ limit: "2mb" }));
app.use("/api/operating-expenses/etax", express.json({ limit: "5mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof InternalTransferError) {
    res.status(409).json({ error: error.message });
    return;
  }
  const pgError = error?.cause ?? error;
  if (error instanceof PayrollClosureConflict || error instanceof PayrollOpeningConflict || pgError?.code === "PCL01") {
    res.status(409).json({ error: error instanceof PayrollClosureConflict || error instanceof PayrollOpeningConflict ? error.message : pgError.message });
    return;
  }
  if (error instanceof PayrollBalancesNotReadyError || error instanceof PayrollSnapshotMissingError) {
    res.status(409).json({ error: error.message });
    return;
  }
  if (error instanceof PayrollConfigurationError) {
    res.status(422).json({ error: error.message });
    return;
  }
  const isMalformedJson = error instanceof Error
    && "status" in error
    && error.status === 400
    && "type" in error
    && error.type === "entity.parse.failed";

  if ((error instanceof Error && error.name === "ZodError") || isMalformedJson) {
    res.status(400).json({ error: error.message });
    return;
  }

  req.log.error({ err: error }, "Unhandled request error");
  res.status(500).json({ error: "Серверийн алдаа гарлаа" });
};

app.use(errorHandler);

export default app;
