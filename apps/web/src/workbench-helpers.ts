import { firstLesson, type Course, type Profile, type State, type Task } from "./api";

/**
 * 兼容工作台 v3 扩展字段：
 * - origin: 区分自由闯关与家长派单闯关（自由闯关仅用于学情与回执）
 * - paperId / paperResolved: 纸卷阶段关联原卷 ID 与已核对题数
 */
export type WorkbenchTask = Task & {
  origin?: "free_drill" | "assigned_drill";
  paperId?: string;
  paperResolved?: number;
};

export type WorkbenchPaper = State["papers"][number] & {
  taskId?: string;
  paperCode?: string;
  code?: string;
  title?: string;
  archived?: number;
  missing?: string[];
};

export type BookProgress = {
  mathUnitId?: string;
  chineseUnitId?: string;
};

export function asWorkbenchTask(task: Task): WorkbenchTask {
  return task as WorkbenchTask;
}

export function asWorkbenchPaper(
  paper: State["papers"][number],
): WorkbenchPaper {
  return paper as WorkbenchPaper;
}

/** 自由闯关记录：只用于学情和回执，不作为待完成派单 */
export function isFreeDrill(task: Task): boolean {
  return asWorkbenchTask(task).origin === "free_drill";
}

/** 关联原卷的回传子任务（kind='paper' && paperId），避免首页与原卷/巩固卷重复计数 */
export function isLinkedPaperSubtask(task: Task): boolean {
  const t = asWorkbenchTask(task);
  return t.kind === "paper" && Boolean(t.paperId);
}

/** 估算单项屏幕任务时长（分钟）；纸笔卷与拍照批改不计入屏幕时长 */
export function estimatedTaskMinutes(task: Task): number {
  if (task.kind === "print" || task.kind === "paper") return 0;
  if (task.kind === "oral") return 3;
  if (task.kind === "dictation") return 4;
  if (task.kind === "interactive_drill") return 5;
  const count = task.items.length || 3;
  return Math.max(3, Math.min(8, count + 1));
}

/**
 * 判断数学课次是否属于计算/口算类单元。
 * 排除实践活动、图形、分类、时间、数的认识、应用题等非纯计算单元，
 * 确保标记为「口算热身」的任务对应计算题，否则准确命名为「数学同步练习」。
 */
export function isCalcMathCourse(course?: Course): boolean {
  if (!course || course.subject !== "数学") return false;
  if (course.category === "实践活动") return false;
  const t = course.title;
  const isIntroMultiplication = /乘法.*认识/.test(t);
  if (
    !isIntroMultiplication &&
    /解决问题|应用|关系|意义|估算|凑十法|平均分|认识|比较|大小|组成|读法|写法|顺序|几和第几|分与合|十位|图形|拼|七巧板|分类|厘米|米|线段|尺子|时间|钟面|人民币|购物|数独|规律|上下|找一找|导游|连环画/.test(
      t,
    )
  ) {
    return false;
  }
  return /加|减|乘|除|口诀|求商|口算|笔算|计算/.test(t);
}

export function defaultMathCourse(mathCourses: Course[]): Course | undefined {
  return (
    mathCourses.find((c) => c.category !== "实践活动") ?? mathCourses[0]
  );
}

export function defaultChineseCourse(
  chineseCourses: Course[],
): Course | undefined {
  return firstLesson(chineseCourses);
}

function progressStorageKey(child: Pick<Profile, "id" | "grade" | "term">) {
  return `zhiya-progress:${child.id}:${child.grade}:${child.term}`;
}

export function loadBookProgress(
  child: Pick<Profile, "id" | "grade" | "term">,
): BookProgress {
  try {
    const raw = localStorage.getItem(progressStorageKey(child));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return {
      mathUnitId:
        typeof parsed.mathUnitId === "string" ? parsed.mathUnitId : undefined,
      chineseUnitId:
        typeof parsed.chineseUnitId === "string"
          ? parsed.chineseUnitId
          : undefined,
    };
  } catch {
    return {};
  }
}

export function saveBookProgress(
  child: Pick<Profile, "id" | "grade" | "term">,
  next: BookProgress,
): void {
  try {
    localStorage.setItem(progressStorageKey(child), JSON.stringify(next));
  } catch {
    // 忽略隐私模式或配额异常
  }
}
