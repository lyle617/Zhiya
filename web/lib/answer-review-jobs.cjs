const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const conflict = message => Object.assign(new Error(message), { status: 409 });

class AnswerReviewJobs {
  #db;
  #running = new Map();
  #closed = false;

  constructor(file, formatError) {
    this.formatError = formatError;
    this.#db = new DatabaseSync(file);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS answer_review_jobs (
        id TEXT PRIMARY KEY, tenantId TEXT NOT NULL, studentId TEXT NOT NULL, answerId TEXT NOT NULL,
        sourceSnapshot TEXT NOT NULL, state TEXT NOT NULL, progress TEXT, draft TEXT, message TEXT,
        startedAt INTEGER NOT NULL, finishedAt INTEGER
      );
      CREATE INDEX IF NOT EXISTS answer_review_scope
        ON answer_review_jobs(tenantId, studentId, answerId, sourceSnapshot);
      CREATE UNIQUE INDEX IF NOT EXISTS answer_review_pending
        ON answer_review_jobs(tenantId, studentId, answerId, sourceSnapshot) WHERE state='pending';
      CREATE TABLE IF NOT EXISTS answer_review_requests (
        tenantId TEXT NOT NULL, studentId TEXT NOT NULL, requestId TEXT NOT NULL,
        jobId TEXT NOT NULL REFERENCES answer_review_jobs(id) ON DELETE CASCADE,
        PRIMARY KEY (tenantId, studentId, requestId)
      );
    `);
    this.#db.prepare("UPDATE answer_review_jobs SET state='failed', message=?, finishedAt=? WHERE state='pending'")
      .run('服务已重启，重新批阅可以继续。', Date.now());
  }

  #view(row) {
    if (!row) return null;
    const { id, answerId, state, progress, message, startedAt, finishedAt } = row;
    return { id, answerId, state, progress: progress ? JSON.parse(progress) : null, message, startedAt, finishedAt };
  }

  get({ tenantId, studentId }, answerId, sourceSnapshot, requestId) {
    const scope = [tenantId, studentId, answerId, sourceSnapshot];
    const where = 'WHERE tenantId=? AND studentId=? AND answerId=? AND sourceSnapshot=?';
    const job = requestId
      ? this.#db.prepare(`SELECT * FROM answer_review_jobs ${where} AND id=(SELECT jobId FROM answer_review_requests
        WHERE tenantId=? AND studentId=? AND requestId=?)`).get(...scope, tenantId, studentId, requestId)
      : this.#db.prepare(`SELECT * FROM answer_review_jobs ${where} ORDER BY rowid DESC LIMIT 1`).get(...scope);
    const saved = job?.state === 'complete' ? job : this.#db.prepare(
      `SELECT draft FROM answer_review_jobs ${where} AND state='complete' ORDER BY rowid DESC LIMIT 1`
    ).get(...scope);
    return { job: this.#view(job), draft: saved?.draft ? JSON.parse(saved.draft) : null };
  }

  hasRequest({ tenantId, studentId }, requestId) {
    return Boolean(this.#db.prepare('SELECT 1 FROM answer_review_requests WHERE tenantId=? AND studentId=? AND requestId=?')
      .get(tenantId, studentId, requestId));
  }

  status({ tenantId, studentId }, answerId, sourceSnapshot) {
    return this.#db.prepare(`SELECT state FROM answer_review_jobs
      WHERE tenantId=? AND studentId=? AND answerId=? AND sourceSnapshot=? ORDER BY rowid DESC LIMIT 1`)
      .get(tenantId, studentId, answerId, sourceSnapshot)?.state;
  }

  submit({ tenantId, studentId }, { answerId, requestId }, sourceSnapshot, run) {
    if (this.#closed) throw Object.assign(new Error('服务已关闭'), { status: 503 });
    this.#db.exec('BEGIN IMMEDIATE');
    let row;
    let created = false;
    try {
      row = this.#db.prepare(`SELECT job.* FROM answer_review_jobs job JOIN answer_review_requests request ON job.id=request.jobId
        WHERE request.tenantId=? AND request.studentId=? AND request.requestId=?`).get(tenantId, studentId, requestId);
      if (row) {
        if (row.answerId !== answerId || row.sourceSnapshot !== sourceSnapshot) throw conflict('作答已变化，请重新打开。');
      } else {
        row = this.#db.prepare(`SELECT * FROM answer_review_jobs
          WHERE tenantId=? AND studentId=? AND answerId=? AND sourceSnapshot=? AND state='pending'`)
          .get(tenantId, studentId, answerId, sourceSnapshot);
        if (!row) {
          row = { id: randomUUID(), answerId, state: 'pending', startedAt: Date.now() };
          this.#db.prepare(`INSERT INTO answer_review_jobs(id,tenantId,studentId,answerId,sourceSnapshot,state,startedAt)
            VALUES (?,?,?,?,?,'pending',?)`).run(row.id, tenantId, studentId, answerId, sourceSnapshot, row.startedAt);
          created = true;
        }
        this.#db.prepare('INSERT INTO answer_review_requests(tenantId,studentId,requestId,jobId) VALUES (?,?,?,?)')
          .run(tenantId, studentId, requestId, row.id);
      }
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
    if (!created) return this.#view(row);

    const controller = new AbortController();
    const saveProgress = this.#db.prepare("UPDATE answer_review_jobs SET progress=? WHERE id=? AND state='pending'");
    const finish = this.#db.prepare("UPDATE answer_review_jobs SET state=?,draft=?,message=?,finishedAt=? WHERE id=? AND state='pending'");
    let lastProgress = 0;
    let lastPhase;
    const work = Promise.resolve().then(async () => {
      try {
        const draft = await run(controller.signal, progress => {
          const now = Date.now();
          if (progress.phase === lastPhase && now - lastProgress < 750) return;
          saveProgress.run(JSON.stringify(progress), row.id);
          lastPhase = progress.phase;
          lastProgress = now;
        }, this.#view(row));
        finish.run('complete', JSON.stringify(draft), null, Date.now(), row.id);
      } catch (error) {
        finish.run('failed', null, this.formatError(error), Date.now(), row.id);
      }
    }).finally(() => this.#running.delete(row.id));
    this.#running.set(row.id, { controller, work });
    return this.#view(row);
  }

  clearTenant(tenantId) {
    this.#db.prepare('DELETE FROM answer_review_jobs WHERE tenantId=?').run(tenantId);
  }

  clearAnswer({ tenantId, studentId }, answerId) {
    this.#db.prepare('DELETE FROM answer_review_jobs WHERE tenantId=? AND studentId=? AND answerId=?').run(tenantId, studentId, answerId);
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

module.exports = { AnswerReviewJobs };
