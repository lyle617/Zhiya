const {RETAKE_FILE,updateFeedback,preserveReportFeedback} = require("./question-feedback.cjs");
const {feedbackReport,photoFingerprint} = require("./automatic-feedback.cjs");
const { normalizeTopicRefs } = require("./topic-refs.cjs");
const { causeSourceHash } = require("./practice-context.cjs");
const { validQuestionType, identifyQuestionType } = require("./practice-question-types.cjs");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const IMAGE_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"]
]);
const MAX_IMAGES = 24;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FILE_PATTERN = /^page-\d{3}\.jpe?g$|^page-\d{3}\.png$|^page-\d{3}\.webp$/i;

function cleanText(value, maxLength, fallback = "") {
  return String(value == null ? "" : value).trim().slice(0, maxLength) || fallback;
}

function isValidNoteId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function uploadedPostId(recordType, studentId, uploadActor, uploadId) {
  if (![studentId, uploadActor, uploadId].every(value => typeof value === "string" && UUID_PATTERN.test(value))) {
    throw Object.assign(new Error("上传操作编号无效"), { status: 422 });
  }
  const key = createHash("sha256").update(JSON.stringify([recordType, studentId, uploadActor, uploadId])).digest("hex");
  return [key.slice(0, 8), key.slice(8, 12), "4" + key.slice(13, 16), "8" + key.slice(17, 20), key.slice(20, 32)].join("-");
}

function toSummary(post) {
  const supplementalImages = post.images.filter((image) => image.supplemental === true).length;
  return {
    id: post.id,
    _revision: post._revision || 1,
    recordType: post.recordType || "post",
    title: post.title,
    author: post.author,
    studentName: post.studentName || "",
    source: post.source,
    sourceUrl: post.sourceUrl,
    noteId: post.noteId,
    collectedAt: post.collectedAt,
    expectedImages: post.expectedImages || post.images.length - supplementalImages,
    sourcePageCount: post.images.length - supplementalImages,
    supplementalImages,
    missingImages: Array.isArray(post.pendingIndexes) ? post.pendingIndexes.length : 0,
    removedImages: Math.max(0, post.images.length - post.pageOrder.length),
    reviewStatus: post.reviewStatus || "pending",
    reviewRevision: post.reviewRevision || 0,
    trainingId: post.trainingId || "",
    trainingSubmission: post.trainingSubmission,
    ...(post.childPhotoAutoReview === true ? {childPhotoAutoReview: true} : {}),
    ...(post.feedbackPhotoFingerprint && post.feedbackPhotoFingerprint === photoFingerprint(post) ? {childPhotoFeedback:true} : {}),
    ...(post.autoFeedback ? {autoFeedback:{released:post.autoFeedback.released,pending:post.autoFeedback.pending,publishedAt:post.autoFeedback.publishedAt}} : {}),
    linkedPostId: post.linkedPostId || null,
    subject: post.subject || "",
    studentId: post.studentId || null,
    images: post.images,
    pageOrder: post.pageOrder,
    pages: post.pageOrder.length
  };
}

class PostStore {
  constructor(rootPath, options = {}) {
    this.rootPath = rootPath;
    this.defaultSubject = options.defaultSubject || "";
    this.textbooks = options.textbooks;
    this.writeTail = Promise.resolve();
  }

  serialize(task) {
    const current = this.writeTail.then(task, task);
    this.writeTail = current.catch(() => {});
    return current;
  }

  async initialize() {
    await fs.mkdir(this.rootPath, { recursive: true });
    const entries = await fs.readdir(this.rootPath, { withFileTypes: true });
    await Promise.all(entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(".tmp-"))
      .map((entry) => fs.rm(path.join(this.rootPath, entry.name), { recursive: true, force: true })));
    await Promise.all(entries
      .filter((entry) => entry.isDirectory() && UUID_PATTERN.test(entry.name))
      .map(async (entry) => {
        const directory = path.join(this.rootPath, entry.name);
        const files = await fs.readdir(directory, { withFileTypes: true });
        await Promise.all(files
          .filter((file) => file.isFile() && /^\.post-[0-9a-f-]+\.tmp$/i.test(file.name))
          .map((file) => fs.rm(path.join(directory, file.name), { force: true })));
      }));
  }

  postDirectory(id) {
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) throw new Error("无效的帖子编号");
    return path.join(this.rootPath, id);
  }

  async readPost(id) {
    const directory = this.postDirectory(id);
    const raw = await fs.readFile(path.join(directory, "post.json"), "utf8");
    const post = JSON.parse(raw);
    if (!post || post.id !== id || !Array.isArray(post.images) || !Array.isArray(post.pageOrder)) {
      throw new Error("帖子数据格式无效");
    }
    return post;
  }

  async listPosts(recordType) {
    await fs.mkdir(this.rootPath, { recursive: true });
    const entries = await fs.readdir(this.rootPath, { withFileTypes: true });
    const posts = await Promise.all(entries
      .filter((entry) => entry.isDirectory() && UUID_PATTERN.test(entry.name))
      .map(async (entry) => {
        try { return toSummary(await this.readPost(entry.name)); }
        catch { return null; }
      }));
    return posts.filter((post) => post && (!recordType || post.recordType === recordType)).sort((a, b) => b.collectedAt.localeCompare(a.collectedAt));
  }

  async getPost(id) {
    const post = await this.readPost(id);
    return { ...toSummary(post), review:await this.currentReview(post) };
  }

  async getAiReviewSource(id) {
    const post = await this.readPost(id);
    const record = { ...toSummary(post), review: await this.currentReview(post) };
    // Reconstruct the pre-rename snapshot so existing and in-flight drafts keep their key.
    return { record, source: post.aiReviewBeforeRename ? { ...record, ...post.aiReviewBeforeRename } : record };
  }

  async readAiReviewDraft(id, sourceSnapshot) {
    return this.readReviewDraftFile(id,sourceSnapshot,'ai-review-draft.json');
  }

  async readAutomaticFeedbackDraft(id, sourceSnapshot) {
    return this.readReviewDraftFile(id,sourceSnapshot,'automatic-feedback-draft.json');
  }

  async readReviewDraftFile(id, sourceSnapshot, file) {
    try {
      const value = JSON.parse(await fs.readFile(path.join(this.postDirectory(id),file), "utf8"));
      return value.sourceSnapshot === sourceSnapshot ? value : null;
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  saveAiReviewDraft(id, value) {
    return this.serialize(async () => {
      const directory = this.postDirectory(id);
      const temporaryFile = path.join(directory, ".post-" + randomUUID() + ".tmp");
      try {
        await fs.writeFile(temporaryFile, JSON.stringify(value), { flag: "wx", mode: 0o600 });
        await fs.rename(temporaryFile, path.join(directory, "ai-review-draft.json"));
      } finally {
        await fs.rm(temporaryFile, { force: true });
      }
    });
  }

  publishAutomaticFeedback(id, sourceSnapshot, draft) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if (post.recordType !== 'answer' || post.reviewStatus !== 'pending' || post.reviewRevision ||
          post.feedbackPhotoFingerprint !== photoFingerprint(post) || !draft.feedbackEvidence) return;
      post.review = feedbackReport(draft,post.pageOrder);
      const pending = post.review.filter(row => row.feedbackDecision.status === 'held').length;
      post.autoFeedback = {sourceSnapshot,released:post.review.length-pending,pending,publishedAt:new Date().toISOString()};
      post.feedbackPrevious = {};
      post.review.forEach((row,index) => {
        if (row.feedbackDecision.status === 'held') post.feedbackPrevious[index] = {...draft.review[index],questionNo:row.questionNo};
      });
      post.reviewRevision = 1;
      post.reviewStatus = 'confirmed';
      post.reviewUpdatedAt = new Date().toISOString();
      const directory = this.postDirectory(id);
      await fs.copyFile(path.join(directory,'ai-review-draft.json'),path.join(directory,'automatic-feedback-draft.json'));
      await this.writePost(post);
    });
  }

  async currentReview(post) {
    const review = post.review || [];
    const cited = review.filter(q => q.textbookRefs?.some(ref => ref.relation === 'source' || ref.relation === 'answer'));
    if (!this.textbooks || !cited.length) return review;
    const current = await this.textbooks.forSave(cited,post.subject,await this.reviewPageHashes(post),post.linkedPostId,cited.map(q=>q.textbookRefs));
    const byQuestion = new Map(cited.map((q,index)=>[q,current[index]]));
    return review.map(q=>byQuestion.get(q) || q);
  }

  async createPost(input) {
    return this.serialize(() => this.createPostLocked(input));
  }

  async uploadedPost(recordType, studentId, uploadActor, uploadId) {
    const id = uploadedPostId(recordType, studentId, uploadActor, uploadId);
    const post = await this.readPost(id).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    return post?.uploadFingerprint && post.studentId === studentId && post.recordType === recordType ? toSummary(post) : null;
  }

  async createPostLocked(input) {
    if (!input || typeof input !== "object") throw new Error("缺少帖子内容");
    const recordType = input.recordType === "answer" ? "answer" : "post";
    const source = recordType === "answer" ? "学生作答" : input.source === "本地导入" ? "本地导入" : "小红书采集";
    let uploadReceipt;
    if(input.uploadId!==undefined){
      const id=uploadedPostId(recordType,input.studentId,input.uploadActor,input.uploadId);
      const fingerprint=createHash('sha256').update(JSON.stringify([input.title,input.subject,input.linkedPostId,input.trainingId,
        Array.isArray(input.images)?input.images.map(page=>[page?.base64,page?.mime,page?.width,page?.height,page?.sourceIndex]):null])).digest('hex');
      const saved=await this.readPost(id).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      if(saved){
        if(saved.uploadFingerprint!==fingerprint)throw Object.assign(new Error('同一次上传包含不同内容，请重新确认'),{status:409});
        return {duplicate:true,post:toSummary(saved)};
      }
      uploadReceipt={id,fingerprint};
    }
    let title = cleanText(input.title, 160, "未命名试卷");
    // 同类记录标题重名时自动追加序号（固定格式）：错题本/列表能区分不同来源；
    // 输入标题本身已带"（n）"尾缀时，从基准名继续找下一个可用序号
    const siblingTitles = (await this.listPosts(recordType)).filter(post => (post.studentId || null) === (input.studentId || null)).map((post) => post.title);
    if (siblingTitles.includes(title)) {
      const baseMatch = title.match(/^(.*)（(\d+)）$/);
      const base = baseMatch ? baseMatch[1] : title;
      let sequence = baseMatch ? Number(baseMatch[2]) + 1 : 2;
      while (siblingTitles.includes(base + "（" + sequence + "）")) sequence++;
      title = base + "（" + sequence + "）";
    }
    const author = cleanText(input.author, 100);
    const noteId = isValidNoteId(input.noteId) ? input.noteId : null;
    let sourceUrl = "";
    try {
      const url = new URL(String(input.sourceUrl || ""));
      if (url.protocol === "https:" && (url.hostname === "xiaohongshu.com" || url.hostname.endsWith(".xiaohongshu.com"))) {
        sourceUrl = url.href.slice(0, 2048);
      }
    } catch {}

    if (!Array.isArray(input.images) || input.images.length < 1 || input.images.length > MAX_IMAGES) {
      throw new Error("图片数量需在 1 到 " + MAX_IMAGES + " 张之间");
    }

    const expectedImages = source === "小红书采集" ? Number(input.expectedImages || input.images.length) : input.images.length;
    if (!Number.isInteger(expectedImages) || expectedImages < input.images.length || expectedImages > MAX_IMAGES) {
      throw new Error("笔记图片总数无效");
    }
    const images = [];
    let totalBytes = 0;
    for (let index = 0; index < input.images.length; index++) {
      const item = input.images[index];
      if (!item || typeof item !== "object" || !IMAGE_TYPES.has(item.mime)) {
        throw new Error("第 " + (index + 1) + " 张图片格式不支持，请使用 JPG、PNG 或 WebP");
      }
      if (typeof item.base64 !== "string" || item.base64.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9+/]*={0,2}$/.test(item.base64)) {
        throw new Error("第 " + (index + 1) + " 张图片数据无效或过大");
      }
      const bytes = Buffer.from(item.base64, "base64");
      if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || bytes.toString("base64") !== item.base64) {
        throw new Error("第 " + (index + 1) + " 张图片数据无效或超过 16 MB");
      }
      totalBytes += bytes.length;
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error("图片总大小不能超过 80 MB");
      const extension = IMAGE_TYPES.get(item.mime);
      const sourceIndex = Number.isInteger(item.sourceIndex) ? item.sourceIndex : index;
      if (sourceIndex < 0 || sourceIndex >= expectedImages || images.some((image) => image.sourceIndex === sourceIndex)) {
        throw new Error("图片页码无效或重复");
      }
      const file = "page-" + String(sourceIndex + 1).padStart(3, "0") + "." + extension;
      images.push({
        file,
        mime: item.mime,
        bytes,
        sourceIndex,
        width: Number.isInteger(item.width) ? Math.max(0, Math.min(item.width, 20000)) : 0,
        height: Number.isInteger(item.height) ? Math.max(0, Math.min(item.height, 20000)) : 0
      });
    }

    if (source === "小红书采集" && noteId) {
      const existing = (await this.listPosts()).find((post) => post.noteId === noteId && (post.studentId || null) === (input.studentId || null));
      if (existing) {
        const existingPost = await this.readPost(existing.id);
        if (existingPost.expectedImages !== expectedImages) throw new Error("笔记图片数量已变化，请刷新详情页后重新采集");
        const existingPositions = new Set(existingPost.images.filter((image) => image.supplemental !== true).map((image) => image.sourceIndex));
        const pendingPositions = new Set(existingPost.pendingIndexes || []);
        const missingImages = images.filter((image) => pendingPositions.has(image.sourceIndex) && !existingPositions.has(image.sourceIndex));
        if (!missingImages.length) {
          // 全部页面已在：用本次抓取的字节刷新已有页面（可提升已采集图片的画质）；
          // 字节一致则跳过，页面清单/科目/批阅数据保持不变
          let updatedCount = 0;
          const bySourceIndex = new Map(images.map((image) => [image.sourceIndex, image]));
          const directory = this.postDirectory(existing.id);
          for (const image of existingPost.images) {
            if (image.supplemental === true) continue;
            const incoming = bySourceIndex.get(image.sourceIndex);
            if (!incoming) continue;
            if (!/\.jpe?g$/i.test(image.file)) continue;  // 旧格式文件跳过（当前管线均为 jpg）
            const incomingBytes = incoming.bytes;
            if (!incomingBytes || !incomingBytes.length) continue;
            const filePath = path.join(directory, image.file);
            const current = await fs.readFile(filePath).catch(() => null);
            if (current && current.equals(incomingBytes)) continue;
            await fs.writeFile(filePath, incomingBytes);
            image.mime = incoming.mime;
            image.width = incoming.width;
            image.height = incoming.height;
            updatedCount++;
          }
          if (updatedCount) await this.writePost(existingPost);
          return { duplicate: true, added: 0, updated: updatedCount, post: toSummary(existingPost) };
        }
        const directory = this.postDirectory(existing.id);
        const savedFiles = [];
        try {
          for (const image of missingImages) {
            await fs.writeFile(path.join(directory, image.file), image.bytes, { flag: "wx" });
            savedFiles.push(image.file);
          }
          const post = existingPost;
          const addedImages = missingImages.map(({ bytes, ...image }) => image);
          post.images.push(...addedImages);
          const pageOrder = post.pageOrder.slice();
          for (const image of addedImages.sort((a, b) => a.sourceIndex - b.sourceIndex)) {
            const nextSourcePosition = pageOrder.findIndex((file) => {
              const existingImage = post.images.find((item) => item.file === file);
              return existingImage && existingImage.supplemental !== true && existingImage.sourceIndex > image.sourceIndex;
            });
            const firstSupplementalPosition = pageOrder.findIndex((file) => post.images.find((item) => item.file === file)?.supplemental === true);
            const insertAt = nextSourcePosition >= 0
              ? nextSourcePosition
              : firstSupplementalPosition >= 0 ? firstSupplementalPosition : pageOrder.length;
            pageOrder.splice(insertAt, 0, image.file);
          }
          post.pageOrder = pageOrder;
          const addedPositions = new Set(missingImages.map((image) => image.sourceIndex));
          post.pendingIndexes = (post.pendingIndexes || []).filter((position) => !addedPositions.has(position));
          await this.writePost(post);
          return { duplicate: true, added: missingImages.length, post: toSummary(post) };
        } catch (error) {
          await Promise.all(savedFiles.map((file) => fs.rm(path.join(directory, file), { force: true })));
          throw error;
        }
      }
    }

    const id = uploadReceipt?.id || randomUUID();
    const temporaryDirectory = path.join(this.rootPath, ".tmp-" + id);
    const finalDirectory = this.postDirectory(id);
    const postImages = images.map(({ bytes, ...image }) => image);
    const post = {
      schemaVersion: 1,
      _revision: 1,
      id,
      ...(uploadReceipt?{uploadFingerprint:uploadReceipt.fingerprint}:{}),
      recordType,
      title,
      author,
      studentName: recordType === "answer" ? cleanText(input.studentName, 80) : "",
      source,
      sourceUrl,
      noteId,
      collectedAt: new Date().toISOString(),
      expectedImages,
      // 每条记录都必须有科目：显式指定 > 标题推断 > 默认科目
      subject: cleanText(input.subject, 20) || this.defaultSubject,
      studentId: typeof input.studentId === "string" && UUID_PATTERN.test(input.studentId) ? input.studentId : null,
      linkedPostId: this.resolveLinkedPostId(input.linkedPostId),
      ...(recordType === "answer" && input.trainingId ? {trainingId: this.resolveLinkedPostId(input.trainingId)} : {}),
      ...(recordType === "answer" && input.childPhotoAutoReview === true ? {childPhotoAutoReview: true} : {}),
      ...(recordType === "answer" ? {trainingSubmission: "paper-questions"} : {}),
      images: postImages,
      pendingIndexes: Array.from({ length: expectedImages }, (_, index) => index).filter((index) => !postImages.some((image) => image.sourceIndex === index)),
      pageOrder: postImages.map((image) => image.file),
      reviewStatus: "pending",
      review: []
    };
    if (recordType === 'answer' && input.childPhotoFeedback === true) post.feedbackPhotoFingerprint = photoFingerprint(post);

    await fs.mkdir(temporaryDirectory, { recursive: false });
    try {
      await Promise.all(images.map((image) => fs.writeFile(path.join(temporaryDirectory, image.file), image.bytes, { flag: "wx" })));
      await fs.writeFile(path.join(temporaryDirectory, "post.json"), JSON.stringify(post, null, 2), { flag: "wx" });
      await fs.rename(temporaryDirectory, finalDirectory);
    } catch (error) {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
      throw error;
    }
    return { duplicate: false, post: toSummary(post) };
  }

  async renamePost(id, title) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      const nextTitle = cleanText(title, 160, post.title);
      if (nextTitle === post.title) return toSummary(post);
      const keepReviewSource = post.recordType === "answer";
      if (keepReviewSource && !post.aiReviewBeforeRename) {
        post.aiReviewBeforeRename = { title: post.title, _revision: post._revision || 1 };
      }
      post.title = nextTitle;
      await this.writePost(post, { keepReviewSource });
      return toSummary(post);
    });
  }

  async reorderPost(id, order) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      const allowed = new Set(post.images.map((image) => image.file));
      // 打印页序是视图定制：允许是全部图片的任意子集排列（被移除的页不在其中）
      if (!Array.isArray(order) || order.length > allowed.size || new Set(order).size !== order.length || order.some((file) => !allowed.has(file))) {
        throw new Error("页面顺序与当前图片不匹配");
      }
      post.pageOrder = order.slice();
      await this.writePost(post);
      return toSummary(post);
    });
  }

  async appendPostImages(id, inputImages) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if (post.recordType === "answer") throw new Error("学生作答请从批阅页添加图片");
      if (!Array.isArray(inputImages) || !inputImages.length || inputImages.length > MAX_IMAGES) throw new Error("请选择 1 到 " + MAX_IMAGES + " 张图片");
      if (post.images.length + inputImages.length > MAX_IMAGES) throw new Error("一份试卷最多保存 " + MAX_IMAGES + " 张图片");
      const knownFiles = new Set(post.images.map((image) => image.file));
      const knownNumbers = new Set(post.images.map((image) => Number(String(image.file).match(/^page-(\d{3})\./)?.[1])));
      if (post.pageOrder.some((file) => !knownFiles.has(file)) || new Set(post.pageOrder).size !== post.pageOrder.length) {
        throw new Error("当前试卷图片清单不完整，请重新打开帖子池后重试");
      }

      const directory = this.postDirectory(id);
      let totalBytes = 0;
      for (const image of post.images) {
        if (!FILE_PATTERN.test(image.file)) throw new Error("当前试卷图片清单无效");
        const info = await fs.stat(path.join(directory, image.file));
        if (!info.isFile()) throw new Error("当前试卷有图片文件无法读取：" + image.file);
        totalBytes += info.size;
      }
      const additions = [];
      const minimumSupplementalNumber = (Number.isInteger(post.expectedImages)
        ? post.expectedImages
        : post.images.filter((image) => image.supplemental !== true).length) + 1;
      for (let index = 0; index < inputImages.length; index++) {
        const input = inputImages[index];
        if (!input || typeof input !== "object" || !IMAGE_TYPES.has(input.mime)) throw new Error("第 " + (index + 1) + " 张图片格式不支持，请使用 JPG、PNG 或 WebP");
        if (typeof input.base64 !== "string" || input.base64.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.base64)) {
          throw new Error("第 " + (index + 1) + " 张图片数据无效或过大");
        }
        const bytes = Buffer.from(input.base64, "base64");
        if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || bytes.toString("base64") !== input.base64) throw new Error("第 " + (index + 1) + " 张图片数据无效或超过 16 MB");
        totalBytes += bytes.length;
        if (totalBytes > MAX_TOTAL_BYTES) throw new Error("整份试卷图片总大小不能超过 80 MB");

        const extension = IMAGE_TYPES.get(input.mime);
        let file = "";
        for (let sequence = minimumSupplementalNumber; sequence <= 999; sequence++) {
          if (knownNumbers.has(sequence)) continue;
          const candidate = "page-" + String(sequence).padStart(3, "0") + "." + extension;
          if (!knownFiles.has(candidate)) {
            file = candidate;
            knownNumbers.add(sequence);
            knownFiles.add(candidate);
            break;
          }
        }
        if (!file) throw new Error("无法为补充图片分配页码");
        additions.push({
          file,
          mime: input.mime,
          sourceIndex: null,
          supplemental: true,
          width: Number.isInteger(input.width) ? Math.max(0, Math.min(input.width, 20000)) : 0,
          height: Number.isInteger(input.height) ? Math.max(0, Math.min(input.height, 20000)) : 0,
          bytes
        });
      }

      const savedFiles = [];
      try {
        for (const image of additions) {
          await fs.writeFile(path.join(directory, image.file), image.bytes, { flag: "wx" });
          savedFiles.push(image.file);
        }
        post.images.push(...additions.map(({ bytes, ...image }) => image));
        post.pageOrder.push(...additions.map((image) => image.file));
        post.updatedAt = new Date().toISOString();
        await this.writePost(post);
      } catch (error) {
        await Promise.all(savedFiles.map((file) => fs.rm(path.join(directory, file), { force: true })));
        throw error;
      }
      return toSummary(post);
    });
  }

  async removePostPage(id, file) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if (!FILE_PATTERN.test(file) || !post.images.some((image) => image.file === file)) throw new Error("找不到要移除的图片");
      // 只从打印视图排除：采集到的原始文件与图片清单保持不变，可随时恢复
      post.pageOrder = post.pageOrder.filter((item) => item !== file);
      post.updatedAt = new Date().toISOString();
      await this.writePost(post);
      return toSummary(post);
    });
  }

  // 页面旋转只存元数据（0/90/180/270），文件字节不动；
  // 展示与打印输出按 rotation 用 CSS 转正，随时可改回
  async setPageRotation(id, file, rotation) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if (!FILE_PATTERN.test(file) || !post.images.some((image) => image.file === file)) throw new Error("找不到要旋转的图片");
      const angle = Number(rotation);
      if (![0, 90, 180, 270].includes(angle)) throw new Error("旋转角度无效");
      const image = post.images.find((item) => item.file === file);
      image.rotation = angle;
      post.updatedAt = new Date().toISOString();
      await this.writePost(post);
      return toSummary(post);
    });
  }

  // 原始页序 = 来源页按采集页序 + 补充页按追加序；恢复不改动任何文件
  deriveSourceOrder(post) {
    const sourcePages = post.images
      .filter((image) => image.supplemental !== true)
      .sort((a, b) => (Number.isInteger(a.sourceIndex) ? a.sourceIndex : 0) - (Number.isInteger(b.sourceIndex) ? b.sourceIndex : 0))
      .map((image) => image.file);
    const supplementalPages = post.images.filter((image) => image.supplemental === true).map((image) => image.file);
    return [...sourcePages, ...supplementalPages];
  }

  async setSubject(id, subject) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if (post.recordType === "answer" && post.subject !== cleanText(subject, 20)) {
        post.review = (post.review || []).map(({textbookRefs, ...question}) => ({...question, topicRefs:(question.topicRefs || []).map(ref => ({...ref,status:"suggested"}))}));
        post.reviewRevision = (post.reviewRevision || 0) + 1;
      }
      post.subject = cleanText(subject, 20);
      post.updatedAt = new Date().toISOString();
      await this.writePost(post);
      return toSummary(post);
    });
  }

  // 作答记录可关联试卷库里的原卷。原卷的存在性、类型与学生归属由主进程
  // 通过带学生防护的试卷库校验，这里只做形状检查（两个目录是独立的存储）。
  resolveLinkedPostId(input) {
    if (!input) return null;
    if (typeof input !== "string" || !UUID_PATTERN.test(input)) throw new Error("要关联的原卷记录无效");
    return input;
  }

  async setLinkedPost(id, linkedPostId) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if ((post.recordType || "post") !== "answer") throw new Error("只有作答记录可以关联原卷");
      const next = this.resolveLinkedPostId(linkedPostId);
      if (post.linkedPostId !== next) {
        post.review = (post.review || []).map(question => question.textbookRefs?.some(ref => ref.via === 'linked') ?
          {...question,textbookRefs:question.textbookRefs.filter(ref => ref.via !== 'linked')} : question);
      }
      post.linkedPostId = next;
      post.updatedAt = new Date().toISOString();
      await this.writePost(post);
      return toSummary(post);
    });
  }

  async setStudent(id, studentId) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      const valid = typeof studentId === "string" && UUID_PATTERN.test(studentId);
      post.studentId = valid ? studentId : null;
      post.updatedAt = new Date().toISOString();
      await this.writePost(post);
      return toSummary(post);
    });
  }

  async resetPostOrder(id) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      post.pageOrder = this.deriveSourceOrder(post);
      post.updatedAt = new Date().toISOString();
      await this.writePost(post);
      return toSummary(post);
    });
  }

  async deletePost(id) {
    return this.serialize(async () => {
      await fs.rm(this.postDirectory(id), { recursive: true, force: true });
      return true;
    });
  }

  updateFeedbackQuestion(id, actor, input) {
    return this.serialize(() => updateFeedback(this,id,actor,input));
  }

  async correctQuestion(id, studentId, input, adaptive = {}) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if (post.studentId !== studentId || post.recordType !== 'answer') throw Object.assign(new Error('找不到当前学生的作答'), {status:404});
      if (post.reviewStatus !== 'confirmed') throw Object.assign(new Error('请等家长确认批阅后再订正'), {status:409});
      const conflict = () => Object.assign(new Error('这道题已变化，请重新打开后订正'), {status:409});
      const question = post.review?.[input?.questionIndex];
      if (!Number.isInteger(input?.questionIndex) || !question || input.reviewRevision !== post.reviewRevision ||
          input.questionNo !== question.questionNo || !['错误','部分正确','未作答'].includes(question.result)) throw conflict();
      const previous = question.childCorrection;
      if (previous?.stage || (adaptive.enabled && !previous)) {
        if (require('./adaptive-correction.cjs').advanceCorrection(post,question,input,adaptive)) await this.writePost(post);
        return this.getPost(id);
      }
      const version = previous?.version || 0;
      const checked = input.action === 'finish';
      if (!checked && input.action !== 'submit') throw new Error('订正操作无效');
      if (checked && !previous) throw new Error('先写下你的新答案或想法');
      const text = checked ? previous.text : (typeof input.text === 'string' ? input.text.trim() : '');
      if (!text || text.length > 1000) throw new Error('请写下这次的答案或想法，最多 1000 字');
      if (previous && previous.text === text && previous.checked === checked && (input.version === version - 1 || input.version === version)) {
        return this.getPost(id);
      }
      if (input.version !== version) throw conflict();
      question.childCorrection = {text, checked, version:version+1, updatedAt:new Date().toISOString()};
      await this.writePost(post);
      return this.getPost(id);
    });
  }

  async saveReview(id, questions, confirmed, trainingId) {
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if (post.recordType !== "answer") throw new Error("只有学生作答记录可以批阅");
      if (!Array.isArray(questions) || questions.length > 200) throw new Error("批阅题目数量无效");
      const allowedResults = new Set(["正确", "部分正确", "错误", "未作答", "待核对"]);
      const allowedErrors = new Set(["概念", "计算", "审题", "方法", "其他"]);
      const normalized = questions.map((question, index) => {
        if (!question || typeof question !== "object") throw new Error("第 " + (index + 1) + " 题内容无效");
        const result = cleanText(question.result, 12);
        if (!allowedResults.has(result)) throw new Error("第 " + (index + 1) + " 题判定无效");
        const errorType = cleanText(question.errorType, 12);
        if (result !== "正确" && result !== "待核对" && !allowedErrors.has(errorType)) throw new Error("第 " + (index + 1) + " 题错因无效");
        const questionText = typeof question.questionText === "string" ? cleanText(question.questionText, 3000) : "";
        return {
          questionNo: cleanText(question.questionNo, 24, String(index + 1)),
          ...(questionText ? { questionText } : {}),
          ...(validQuestionType(question.questionType) ? {questionType:question.questionType} : {}),
          studentAnswer: cleanText(question.studentAnswer, 1000),
          result,
          errorType: result === "正确" ? "" : result === "待核对" ? "其他" : errorType,
          knowledgePoints: Array.isArray(question.knowledgePoints)
            ? [...new Set(question.knowledgePoints.map((point) => cleanText(point, 80)).filter(Boolean))].slice(0, 12)
            : [],
          topicRefs: normalizeTopicRefs(question.topicRefs, { suggested: Boolean(post.subject && post.subject !== "数学") })
            .map(ref => result === "待核对" ? {...ref, status:"suggested"} : ref),
          correctAnswer: result === "待核对" ? "" : cleanText(question.correctAnswer, 1000),
          solutionSummary: cleanText(question.solutionSummary, 2000),
          mastered: result !== "待核对" && Boolean(question.mastered)
        };
      });
      const pageHashes = await this.reviewPageHashes(post);
      const textbookContext = createHash("sha256").update(JSON.stringify([post.subject, post.linkedPostId, pageHashes])).digest("hex");
      const toMatch = [], claims = [], previousQuestions = [];
      for (const [index,question] of normalized.entries()) {
        const previous = (post.review || []).find(q => q.questionNo === question.questionNo);
        if (previous?.childCorrection && (!previous.childCorrection.stage || JSON.stringify(previous.topicRefs) === JSON.stringify(question.topicRefs)) && ['错误','部分正确','未作答'].includes(question.result) &&
            ['questionText','questionType','studentAnswer','correctAnswer','solutionSummary','result'].every(key=>previous[key]===question[key]) &&
            (!post.reviewTextbookContext || post.reviewTextbookContext === textbookContext)) {
          question.childCorrection = previous.childCorrection;
        }
        if (this.textbooks) {
          const sameTerms = previous && previous.questionText === question.questionText &&
            JSON.stringify([previous.knowledgePoints, previous.topicRefs]) === JSON.stringify([question.knowledgePoints, question.topicRefs]);
          const supplied = questions[index].textbookRefs;
          if (sameTerms && post.reviewTextbookContext === textbookContext && previous.textbookRefs?.length &&
              previous.textbookRefs.every(ref=>ref.relation==='related') &&
              (supplied === undefined || JSON.stringify(supplied) === JSON.stringify(previous.textbookRefs))) {
            question.textbookRefs = previous.textbookRefs;
          } else {
            toMatch.push(question);
            previousQuestions.push(previous);
            claims.push(supplied === undefined ? previous?.textbookRefs : supplied);
          }
        }
        if (previous?.causeConfirmation &&
          previous.questionText === question.questionText && previous.questionType === question.questionType &&
          previous.causeConfirmation.sourceHash === causeSourceHash(post, question, pageHashes)) {
          question.causeConfirmation = previous.causeConfirmation;
        }
      }
      if (toMatch.length) {
        const matched = await this.textbooks.forSave(toMatch, post.subject, pageHashes, post.linkedPostId, claims, previousQuestions);
        toMatch.forEach((question,index) => { question.textbookRefs = matched[index].textbookRefs; });
      }
      if (this.textbooks) post.reviewTextbookContext = textbookContext;
      preserveReportFeedback(post,normalized);
      post.review = normalized;
      post.reviewRevision = (post.reviewRevision || 0) + 1;
      post.reviewStatus = confirmed ? "confirmed" : "draft";
      if (trainingId !== undefined) post.trainingId = trainingId || null;
      post.reviewUpdatedAt = new Date().toISOString();
      await this.writePost(post);
      return { ...toSummary(post), review: post.review };
    });
  }

  async reviewPageHashes(post) {
    const result = [];
    for (const file of post.pageOrder || []) {
      if (!FILE_PATTERN.test(file) || !post.images.some(image => image.file === file)) throw new Error('原题页面无效');
      result.push(createHash('sha256').update(await fs.readFile(path.join(this.postDirectory(post.id), file))).digest('hex'));
    }
    return result;
  }

  async causeEvidence(id, questionNo) {
    const record = await this.getPost(id), question = record.review.find(q => q.questionNo === questionNo);
    if (!question) throw Object.assign(new Error('找不到原题'), {status:422});
    return { record, question, pageHashes: await this.reviewPageHashes(record) };
  }

  async confirmCause(id, input, actor) {
    if (actor?.role !== 'parent') throw Object.assign(new Error('只有家长可以确认错因'), {status:403});
    return this.serialize(async () => {
      const post = await this.readPost(id);
      if (post.reviewRevision !== input.reviewRevision) throw Object.assign(new Error('批阅已变化，请重新核对'), {status:409});
      const question = (post.review || []).find(q => q.questionNo === input.questionNo);
      const note = String(input.note || '').trim();
      if (!question || post.reviewStatus !== 'confirmed' || !['部分正确','错误','未作答'].includes(question.result) || !['概念','计算','审题','方法','其他'].includes(input.errorType) || !note || note.length > 200 || ['粗心','能力差'].includes(note)) throw Object.assign(new Error('请核对原题并填写具体错因'), {status:422});
      const states = [question.recognition, question.solutionCheck].map(v => v?.status || v?.state);
      if (states.some(v => ['needs_review','conflict','pending'].includes(v)) || question.assessment?.status === 'pending') throw Object.assign(new Error('请先完成批阅复核'), {status:422});
      if (!question.recognition && (!input.legacyReadableChecked || !input.legacyReferenceChecked)) throw Object.assign(new Error('请先核对题意、学生原答及参考解法'), {status:422});
      const questionType=input.questionType||question.causeConfirmation?.questionType||identifyQuestionType(question);
      if(questionType!==undefined&&!validQuestionType(questionType))throw Object.assign(new Error('原错题题型无效'),{status:422});
      question.errorType = input.errorType;
      post.reviewRevision++;
      question.causeConfirmation = {status:'confirmed',errorType:input.errorType,note,confirmedBy:actor.userId || 'desktop-parent',confirmedAt:new Date().toISOString(),reviewRevision:post.reviewRevision,sourceHash:causeSourceHash(post,question,await this.reviewPageHashes(post)),...(questionType?{questionType}:{})};
      await this.writePost(post);
      return {...toSummary(post),review:await this.currentReview(post)};
    });
  }

  async writePost(post, { keepReviewSource = false } = {}) {
    if (!keepReviewSource) delete post.aiReviewBeforeRename;
    post._revision = (post._revision || 1) + 1;
    const directory = this.postDirectory(post.id);
    const temporaryFile = path.join(directory, ".post-" + randomUUID() + ".tmp");
    await fs.writeFile(temporaryFile, JSON.stringify(post, null, 2), { flag: "wx" });
    await fs.rename(temporaryFile, path.join(directory, "post.json"));
  }

  async resolveImage(id, file) {
    if (!FILE_PATTERN.test(file) && !RETAKE_FILE.test(file)) throw new Error("无效的图片文件名");
    const post = await this.readPost(id);
    const image = RETAKE_FILE.test(file)
      ? post.review?.map(row => row.feedbackIssue?.photo).find(photo => photo?.file === file)
      : post.images.find((item) => item.file === file);
    if (!image) throw new Error("图片不存在");
    return { path: path.join(this.postDirectory(id), image.file), mime: image.mime };
  }
}

module.exports = { PostStore, IMAGE_TYPES, MAX_IMAGES, MAX_IMAGE_BYTES, MAX_TOTAL_BYTES };
