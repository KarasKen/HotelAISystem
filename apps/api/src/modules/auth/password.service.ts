import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { createRequire } from "node:module";
import os from "node:os";
import { Worker } from "node:worker_threads";
import { compare, hash } from "bcryptjs";

const ROUNDS = 12;

type PasswordJob = {
  op: "hash" | "compare";
  plain: string;
  rounds?: number;
  passwordHash?: string;
  resolve: (value: string | boolean) => void;
  reject: (error: Error) => void;
};

type PoolWorker = {
  worker: Worker;
  busy: boolean;
};

/**
 * Password hashing runs on worker threads so concurrent logins do not block
 * the request event loop.
 */
@Injectable()
export class PasswordService implements OnModuleDestroy {
  private readonly logger = new Logger(PasswordService.name);
  private readonly size = Math.max(4, Math.min(16, os.availableParallelism() - 2));
  private readonly workers: PoolWorker[] = [];
  private readonly queue: PasswordJob[] = [];
  private nextId = 1;
  private readonly pending = new Map<number, PasswordJob>();
  private started = false;
  private closed = false;
  private fallback = false;

  hash(plain: string): Promise<string> {
    return this.run({ op: "hash", plain, rounds: ROUNDS }).then((value) => String(value));
  }

  verify(plain: string, passwordHash: string): Promise<boolean> {
    return this.run({ op: "compare", plain, passwordHash }).then((value) => Boolean(value));
  }

  async onModuleDestroy(): Promise<void> {
    this.closed = true;
    const waiting = this.queue.splice(0);
    for (const job of waiting) job.reject(new Error("password worker pool closed"));
    await Promise.all(this.workers.map((item) => item.worker.terminate()));
    this.workers.length = 0;
  }

  private run(input: Omit<PasswordJob, "resolve" | "reject">): Promise<string | boolean> {
    if (this.fallback) return this.runInline(input);
    this.ensurePool();
    if (this.fallback) return this.runInline(input);
    return new Promise((resolve, reject) => {
      this.queue.push({ ...input, resolve, reject });
      this.pump();
    });
  }

  private runInline(input: Omit<PasswordJob, "resolve" | "reject">): Promise<string | boolean> {
    if (input.op === "hash") return hash(input.plain, input.rounds ?? ROUNDS);
    return compare(input.plain, input.passwordHash ?? "");
  }

  private ensurePool(): void {
    if (this.started || this.closed) return;
    this.started = true;
    try {
      const require = createRequire(__filename);
      const bcryptPath = require.resolve("bcryptjs");
      let nativePath = "";
      try {
        nativePath = require.resolve("@node-rs/bcrypt");
      } catch {
        nativePath = "";
      }
      const source = `
        const { parentPort } = require("node:worker_threads");
        const bcrypt = require(${JSON.stringify(bcryptPath)});
        let native = null;
        try {
          if (${JSON.stringify(nativePath)}) native = require(${JSON.stringify(nativePath)});
        } catch {
          native = null;
        }
        parentPort.on("message", (msg) => {
          try {
            let result;
            if (native) {
              result = msg.op === "hash"
                ? native.hashSync(msg.plain, { cost: msg.rounds })
                : native.verifySync(msg.plain, msg.passwordHash);
            } else {
              result = msg.op === "hash"
                ? bcrypt.hashSync(msg.plain, msg.rounds)
                : bcrypt.compareSync(msg.plain, msg.passwordHash);
            }
            parentPort.postMessage({ id: msg.id, result });
          } catch (err) {
            parentPort.postMessage({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
          }
        });
      `;
      for (let i = 0; i < this.size; i += 1) {
        const worker = new Worker(source, { eval: true });
        const slot: PoolWorker = { worker, busy: false };
        worker.on("message", (msg: { id: number; result?: string | boolean; error?: string }) => {
          const job = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          slot.busy = false;
          if (!job) {
            this.pump();
            return;
          }
          if (msg.error) job.reject(new Error(msg.error));
          else job.resolve(msg.result ?? false);
          this.pump();
        });
        worker.on("error", (err) => {
          this.logger.warn(`password worker error: ${err.message}`);
          slot.busy = false;
          this.pump();
        });
        this.workers.push(slot);
      }
    } catch (err) {
      this.fallback = true;
      this.logger.warn(
        `password workers unavailable, using inline hashing: ${err instanceof Error ? err.message : "unknown"}`,
      );
    }
  }

  private pump(): void {
    if (this.closed || this.fallback) return;
    for (const slot of this.workers) {
      if (slot.busy) continue;
      const job = this.queue.shift();
      if (!job) return;
      const id = this.nextId;
      this.nextId += 1;
      slot.busy = true;
      this.pending.set(id, job);
      slot.worker.postMessage({
        id,
        op: job.op,
        plain: job.plain,
        rounds: job.rounds,
        passwordHash: job.passwordHash,
      });
    }
  }
}
