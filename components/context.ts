'use client';

import { createContext, useContext } from 'react';
import type { Person } from '@/lib/model';

export type Screen = 'dashboard' | 'attendance' | 'month' | 'weekly' | 'summary' | 'directory' | 'rules' | 'calendar' | 'audit' | 'settings';
export type ScreenParams = Record<string, string>;
export const screenNames: Record<Screen, string> = {
  dashboard: 'ダッシュボード', attendance: '勤怠一覧', month: '月間勤務表', weekly: '週報',
  summary: '集計・出力', directory: '社員・部署', rules: '勤務制度・シフト',
  calendar: '休日カレンダー', audit: '監査ログ', settings: '運用設定',
};
export const adminScreens: Screen[] = ['attendance','summary','directory','rules','calendar','audit','settings'];
export interface WorkspaceState {
  person: Person;
  demo: boolean;
  today: string;
  version: number;
  changed: (message?: string) => void;
  notify: (message: string, error?: boolean) => void;
  go: (screen: Screen, params?: ScreenParams) => void;
  day: (employeeId: string, date: string) => void;
}
export const WorkspaceContext = createContext<WorkspaceState | null>(null);
export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('Workspace context required');
  return context;
}
