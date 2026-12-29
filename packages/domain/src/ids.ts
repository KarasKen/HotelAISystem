/** Opaque branded IDs — keep transport IDs separate from display names. */

export type DomainId<Brand extends string> = string & { readonly __brand: Brand };

export type HotelOwnerId = DomainId<"HotelOwnerId">;
export type HotelId = DomainId<"HotelId">;
export type BranchId = DomainId<"BranchId">;
export type AccountId = DomainId<"AccountId">;
export type RoomId = DomainId<"RoomId">;
export type PadDeviceId = DomainId<"PadDeviceId">;
export type AIInstanceId = DomainId<"AIInstanceId">;
export type StayId = DomainId<"StayId">;
export type GuestBindingId = DomainId<"GuestBindingId">;
export type ContactId = DomainId<"ContactId">;
export type ConversationId = DomainId<"ConversationId">;
export type MessageId = DomainId<"MessageId">;
export type ServiceItemId = DomainId<"ServiceItemId">;
export type TaskId = DomainId<"TaskId">;
export type TaskEventId = DomainId<"TaskEventId">;
export type NotificationId = DomainId<"NotificationId">;
export type DepartmentId = DomainId<"DepartmentId">;
export type ConfigVersionId = DomainId<"ConfigVersionId">;

export function asId<Brand extends string>(value: string): DomainId<Brand> {
  if (!value || value.trim().length === 0) {
    throw new Error("Domain ID must be a non-empty string");
  }
  return value as DomainId<Brand>;
}
