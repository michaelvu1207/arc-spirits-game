// A timer only: the page owns the room, credentials and request backoff.
let timer: ReturnType<typeof setInterval> | undefined;
self.onmessage = (event: MessageEvent<number>) => {
	clearInterval(timer);
	if (event.data > 0) timer = setInterval(() => self.postMessage(0), event.data);
};

export {};
