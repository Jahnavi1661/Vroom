
const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export type User = {
  id: string;
  name: string;
  email: string;
  role: "RIDER" | "DRIVER";
};

export type AuthResponse = {
  token: string;
  user: User;
};

export function saveSession(data: AuthResponse) {
  localStorage.setItem("vroom_token", data.token);
  localStorage.setItem("vroom_user", JSON.stringify(data.user));
}

export function getToken() {
  return localStorage.getItem("vroom_token");
}

export function getUser(): User | null {
  const value = localStorage.getItem("vroom_user");
  return value ? JSON.parse(value) : null;
}

export function updateStoredUser(patch: Partial<User>) {
  const current = getUser();
  if (current) localStorage.setItem("vroom_user", JSON.stringify({ ...current, ...patch }));
}

export function clearSession() {
  localStorage.removeItem("vroom_token");
  localStorage.removeItem("vroom_user");
}

// The API reports validation failures as { fieldErrors: { pricePerSeat: ["..."] } }.
// Turn that into "Check these fields: price per seat" instead of a vague generic error.
function validationMessage(error: unknown): string | null {
  const fields = (error as { fieldErrors?: Record<string, unknown> } | null)?.fieldErrors;
  const names = fields ? Object.keys(fields).filter((k) => fields[k]) : [];
  if (names.length === 0) return null;
  const pretty = names.map((n) => n.replace(/([A-Z])/g, " $1").toLowerCase());
  return `Please check: ${pretty.join(", ")}.`;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      typeof data.error === "string"
        ? data.error
        : validationMessage(data.error) ?? "Something went wrong. Please try again.";

    throw new Error(message);
  }

  return data as T;
}
