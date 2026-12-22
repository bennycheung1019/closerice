// Optional for older clients. A unique primary key also protects simultaneous retries.
export function submissionId(request: Request) {
  const key = request.headers.get("X-Submission-Id");
  if (key === null) return crypto.randomUUID();
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(key) ? key : null;
}
