// Short messages that confirm something happened, such as "Saved". They fade after a moment.

export const notices = $state({ current: "" });

let timer: ReturnType<typeof setTimeout> | undefined;

export function notify(message: string) {
  notices.current = message;
  clearTimeout(timer);
  timer = setTimeout(() => (notices.current = ""), 3500);
}
