import { Platform } from 'react-native';

export const MIN_TOUCH_TARGET = 48;

export const Colors = {
  light: {
    text: '#0F172A',
    textSecondary: '#475569',
    textMuted: '#64748B',
    background: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceElevated: '#F1F5F9',
    border: '#CBD5E1',
    accent: '#D97706',
    accentForeground: '#FFFFFF',
    success: '#047857',
    successBg: '#D1FAE5',
    warning: '#B45309',
    warningBg: '#FEF3C7',
    danger: '#B91C1C',
    dangerBg: '#FEE2E2',
    info: '#1D4ED8',
    infoBg: '#DBEAFE',
    neutralBg: '#E2E8F0',
  },
  dark: {
    text: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    background: '#0B1220',
    surface: '#131C2E',
    surfaceElevated: '#1B2740',
    border: '#2B3A55',
    accent: '#F59E0B',
    accentForeground: '#0B1220',
    success: '#34D399',
    successBg: '#064E3B',
    warning: '#FBBF24',
    warningBg: '#451A03',
    danger: '#F87171',
    dangerBg: '#450A0A',
    info: '#60A5FA',
    infoBg: '#1E3A8A',
    neutralBg: '#1E293B',
  },
} as const;

export type AppPalette = typeof Colors.light | typeof Colors.dark;

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const Radii = {
  sm: 8,
  md: 12,
  lg: 16,
  full: 999,
} as const;

export const Fonts = Platform.select({
  ios: {
    sans: 'System',
    mono: 'Menlo',
  },
  default: {
    sans: 'sans-serif',
    mono: 'monospace',
  },
});
