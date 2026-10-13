import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";

dayjs.extend(relativeTime);

export function timeAgo(dateString?: string) {
  if (!dateString) return "unknown";
  return dayjs(dateString).fromNow();
}