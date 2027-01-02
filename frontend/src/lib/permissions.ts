import type { Role } from '../types/api.ts';

export function isOperatorOrAdmin(role: Role | null | undefined): boolean {
  return role === 'admin' || role === 'operator';
}

export function isAdmin(role: Role | null | undefined): boolean {
  return role === 'admin';
}

export function canModifyDevice(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canExportDevices(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canManageEnrollmentCodes(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canManageGroups(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canEditAccounts(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canImportAccounts(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canExportAccounts(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canDeleteAccounts(role: Role | null | undefined): boolean {
  return isAdmin(role);
}

export function canEditPages(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canImportPages(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canExportPages(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canDeletePages(role: Role | null | undefined): boolean {
  return isAdmin(role);
}

export function canManageIntegrations(role: Role | null | undefined): boolean {
  return isAdmin(role);
}

export function canAckAlerts(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}

export function canExportActivity(role: Role | null | undefined): boolean {
  return isAdmin(role);
}

export function canEditSettings(role: Role | null | undefined): boolean {
  return isAdmin(role);
}

export function canManageUsers(role: Role | null | undefined): boolean {
  return isAdmin(role);
}

export function canSeeDeviceIp(role: Role | null | undefined): boolean {
  return isOperatorOrAdmin(role);
}
