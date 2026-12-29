import { Injectable, NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { requestContext } from "./request-context";

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const requestId = (req.header("x-request-id") || randomUUID()).toString();
    res.setHeader("x-request-id", requestId);
    requestContext.run(
      {
        request_id: requestId,
        task_id: typeof req.body?.task_id === "string" ? req.body.task_id : undefined,
        conversation_id:
          typeof req.body?.conversation_id === "string" ? req.body.conversation_id : undefined,
      },
      () => next(),
    );
  }
}
