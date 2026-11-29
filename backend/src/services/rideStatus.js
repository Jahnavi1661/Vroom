export const transitions = {
  REQUESTED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED:  ["ARRIVED", "CANCELLED"],
  ARRIVED:   ["STARTED", "CANCELLED"],
  STARTED:   ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
};

export const canTransition = (from, to) => transitions[from]?.includes(to) ?? false;

// Who may set which status (ACCEPTED only happens through the accept endpoint)
export const allowedByRole = {
  RIDER:  ["CANCELLED"],
  DRIVER: ["ARRIVED", "STARTED", "COMPLETED", "CANCELLED"],
};