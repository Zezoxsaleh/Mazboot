export const ORDER_STATUS = {
  Placed: "placed",
  Confirmed: "confirmed",
  Preparing: "preparing",
  ReadyForPickup: "ready_for_pickup",
  OnTheWay: "on_the_way",
  Delivered: "delivered",
  Cancelled: "cancelled",

  // Backwards-compat alias (some older data may still store "prepared")
  Prepared: "prepared",
};

// Status flow defines valid transitions between order statuses
// Each key is a current status, and the array contains valid next statuses
export const STATUS_FLOW = {
  placed: ["confirmed"],
  confirmed: ["preparing"],
  preparing: ["ready_for_pickup"],
  ready_for_pickup: ["on_the_way"],
  on_the_way: ["delivered"],
  delivered: [],
  cancelled: [],
};
