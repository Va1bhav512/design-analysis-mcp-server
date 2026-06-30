const LOG_PREFIX = "[design-analysis-mcp]";

export enum LogLevel {
  DEBUG = "DEBUG",
  INFO = "INFO",
  WARN = "WARN",
  ERROR = "ERROR",
}

const currentLevel: LogLevel =
  (process.env.LOG_LEVEL as LogLevel) || LogLevel.INFO;

const levelRank: Record<LogLevel, number> = {
  [LogLevel.DEBUG]: 0,
  [LogLevel.INFO]: 1,
  [LogLevel.WARN]: 2,
  [LogLevel.ERROR]: 3,
};

function shouldLog(level: LogLevel): boolean {
  return levelRank[level] >= levelRank[currentLevel];
}

export function emit(
  level: LogLevel,
  message: string,
  details?: Record<string, unknown>
) {
  if (!shouldLog(level)) return;

  const entry: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    message,
  };
  if (details) entry.details = details;

  const text = JSON.stringify(entry, null, 0);
  if (level === LogLevel.ERROR) {
    process.stderr.write(`${LOG_PREFIX} ${text}\n`);
  } else {
    process.stdout.write(`${LOG_PREFIX} ${text}\n`);
  }
}

export const log = {
  debug: (msg: string, d?: Record<string, unknown>) =>
    emit(LogLevel.DEBUG, msg, d),
  info: (msg: string, d?: Record<string, unknown>) =>
    emit(LogLevel.INFO, msg, d),
  warn: (msg: string, d?: Record<string, unknown>) =>
    emit(LogLevel.WARN, msg, d),
  error: (msg: string, d?: Record<string, unknown>) =>
    emit(LogLevel.ERROR, msg, d),
};
