const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const conflict = message => Object.assign(new Error(message), {status:409});
const phases = new Set(['generate','regenerate','solve','audit']);

class PracticeItemJobs {
  #db;
  #running = new Map();
  #closed = false;

  constructor(file, formatError = error => error.message) {
    this.formatError = formatError;
    this.#db = new DatabaseSync(file);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS item_jobs (
        id TEXT PRIMARY KEY, tenantId TEXT NOT NULL, studentId TEXT NOT NULL,
        trainingId TEXT NOT NULL, itemId TEXT NOT NULL, snapshot TEXT NOT NULL,
        action TEXT NOT NULL, retryId TEXT UNIQUE, state TEXT NOT NULL,
        phase TEXT, resultSnapshot TEXT, message TEXT,
        startedAt INTEGER NOT NULL, finishedAt INTEGER
      );
      CREATE INDEX IF NOT EXISTS item_job_scope ON item_jobs(tenantId, studentId, trainingId, itemId);
      CREATE UNIQUE INDEX IF NOT EXISTS item_job_active ON item_jobs(tenantId, studentId, trainingId) WHERE state='pending';
    `);
    const columns=this.#db.prepare('PRAGMA table_info(item_jobs)').all();
    if(!columns.some(column=>column.name==='attempt'))this.#db.exec('ALTER TABLE item_jobs ADD COLUMN attempt INTEGER');
    if(!columns.some(column=>column.name==='maxAttempts'))this.#db.exec('ALTER TABLE item_jobs ADD COLUMN maxAttempts INTEGER');
    this.#db.prepare("UPDATE item_jobs SET state='failed', message=?, finishedAt=? WHERE state='pending'")
      .run('服务已重启，请核对当前草稿后重试。', Date.now());
  }

  list({tenantId, studentId}) {
    return this.#db.prepare(`
      SELECT id, trainingId, itemId, snapshot, action, state, phase, attempt, maxAttempts, resultSnapshot, message, startedAt, finishedAt
      FROM item_jobs AS job
      WHERE tenantId=? AND studentId=? AND rowid=(
        SELECT max(rowid) FROM item_jobs
        WHERE tenantId=job.tenantId AND studentId=job.studentId AND trainingId=job.trainingId AND itemId=job.itemId
          AND coalesce(resultSnapshot,snapshot)=coalesce(job.resultSnapshot,job.snapshot)
      ) ORDER BY rowid DESC
    `).all(tenantId, studentId);
  }

  pending({tenantId,studentId}, trainingId) {
    return Boolean(this.#db.prepare("SELECT 1 FROM item_jobs WHERE tenantId=? AND studentId=? AND trainingId=? AND state='pending'").get(tenantId,studentId,trainingId));
  }

  submit({tenantId, studentId}, input, currentSnapshot, run) {
    const {trainingId, itemId, action, snapshot, retryId = null} = input;
    const scope = [tenantId, studentId, trainingId];
    const fetch = this.#db.prepare(`SELECT id, trainingId, itemId, snapshot, action, state, phase, attempt, maxAttempts, resultSnapshot, message, startedAt, finishedAt
      FROM item_jobs WHERE tenantId=? AND studentId=? AND trainingId=? AND ` + (retryId
      ? 'retryId=? AND itemId=? AND action=? AND snapshot=?'
      : 'snapshot=? AND itemId=? AND action=? ORDER BY rowid DESC LIMIT 1'));
    const existing = fetch.get(...scope, ...(retryId ? [retryId,itemId,action,snapshot] : [snapshot,itemId,action]));
    if (existing && (currentSnapshot === snapshot || currentSnapshot === existing.resultSnapshot)) return existing;
    if (currentSnapshot !== snapshot) throw conflict('练习已变化，请重新打开。');
    if (this.#closed) throw Object.assign(new Error('服务已关闭'), {status:503});
    if (this.pending({tenantId,studentId},trainingId)) {
      throw conflict('这份草稿正在处理另一项请求。');
    }
    if (retryId && !this.#db.prepare(`SELECT 1 FROM item_jobs WHERE tenantId=? AND studentId=? AND trainingId=?
      AND id=? AND itemId=? AND action=? AND coalesce(resultSnapshot,snapshot)=? AND state IN ('failed','rejected')`)
      .get(...scope,retryId,itemId,action,snapshot)) throw conflict('这次请求已变化，请重新打开。');

    const id = randomUUID(), startedAt = Date.now();
    this.#db.prepare(`INSERT INTO item_jobs (id,tenantId,studentId,trainingId,itemId,snapshot,action,retryId,state,startedAt)
      VALUES (?,?,?,?,?,?,?,?,'pending',?)`).run(id,...scope,itemId,snapshot,action,retryId,startedAt);
    const controller = new AbortController();
    const saveProgress = this.#db.prepare("UPDATE item_jobs SET phase=?,attempt=?,maxAttempts=? WHERE id=? AND state='pending'");
    const finish = this.#db.prepare("UPDATE item_jobs SET state=?,resultSnapshot=?,message=?,finishedAt=? WHERE id=? AND state='pending'");
    let phase,attempt=null,maxAttempts=null;
    const work = Promise.resolve().then(async () => {
      try {
        const result = await run(controller.signal, progress => {
          if(phases.has(progress.phase)){
            const next=Number.isInteger(progress.attempt)?progress.attempt:attempt;
            const limit=Number.isInteger(progress.maxAttempts)?progress.maxAttempts:maxAttempts;
            if(progress.phase===phase&&next===attempt&&limit===maxAttempts)return;
            phase=progress.phase;attempt=next;maxAttempts=limit;
            saveProgress.run(phase,attempt,maxAttempts,id);
          }
        }, id);
        finish.run(result.state,result.resultSnapshot,result.message || null,Date.now(),id);
      } catch (error) {
        finish.run('failed',null,this.formatError(error),Date.now(),id);
      }
    }).finally(() => this.#running.delete(id));
    this.#running.set(id,{controller,work});
    return {id, trainingId, itemId, snapshot, action, state:'pending', startedAt};
  }

  clearTenant(tenantId) {
    this.#db.prepare('DELETE FROM item_jobs WHERE tenantId=?').run(tenantId);
  }

  recover({tenantId,studentId}, trainingId, id, {state,resultSnapshot,message}) {
    this.#db.prepare(`UPDATE item_jobs SET state=?,resultSnapshot=?,message=?,finishedAt=?
      WHERE id=? AND tenantId=? AND studentId=? AND trainingId=? AND state='failed'`)
      .run(state,resultSnapshot,message || null,Date.now(),id,tenantId,studentId,trainingId);
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true;
    const jobs = [...this.#running.values()];
    for (const job of jobs) job.controller.abort();
    await Promise.allSettled(jobs.map(job => job.work));
    this.#db.close();
  }
}

module.exports = { PracticeItemJobs };
