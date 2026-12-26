import type { ComponentProps } from 'react';
import { lazyScreen } from './lazyScreen';
import type { ConnectSection as ConnectSectionType } from './ConnectSection';

/** S1-3: every screen but Home, each in its own chunk (see lazyScreen.tsx). Home and the shell are in the first chunk. */
export const ActivitySection = lazyScreen(() => import('./ActivitySection').then((m) => m.ActivitySection));
export const ConnectSection = lazyScreen<NonNullable<ComponentProps<typeof ConnectSectionType>>>(() =>
  import('./ConnectSection').then((m) => m.ConnectSection),
);
export const WhatXoKnows = lazyScreen(() => import('./WhatXoKnows').then((m) => m.WhatXoKnows));
export const KnowledgeSection = lazyScreen(() => import('./KnowledgeSection').then((m) => m.KnowledgeSection));
export const ContextSection = lazyScreen(() => import('./ContextSection').then((m) => m.ContextSection));
export const GoalsScreen = lazyScreen(() => import('./GoalsScreen').then((m) => m.GoalsScreen));
export const BothSidesScreen = lazyScreen(() => import('./BothSidesScreen').then((m) => m.BothSidesScreen));
export const PromisesScreen = lazyScreen(() => import('./PromisesScreen').then((m) => m.PromisesScreen));
export const FollowUpScreen = lazyScreen(() => import('./FollowUpScreen').then((m) => m.FollowUpScreen));
export const AgreedScreen = lazyScreen(() => import('./AgreedScreen').then((m) => m.AgreedScreen));
export const ResultsScreen = lazyScreen(() => import('./ResultsScreen').then((m) => m.ResultsScreen));
export const ExceptionsScreen = lazyScreen(() => import('./ExceptionsScreen').then((m) => m.ExceptionsScreen));
export const QuestionsScreen = lazyScreen(() => import('./QuestionsScreen').then((m) => m.QuestionsScreen));
export const TeamMemoryScreen = lazyScreen(() => import('./TeamMemoryScreen').then((m) => m.TeamMemoryScreen));
export const SideBySideScreen = lazyScreen(() => import('./SideBySideScreen').then((m) => m.SideBySideScreen));
export const FinishedScreen = lazyScreen(() => import('./FinishedScreen').then((m) => m.FinishedScreen));
export const AppsScreen = lazyScreen(() => import('./AppsScreen').then((m) => m.AppsScreen));
export const ExploreScreen = lazyScreen(() => import('./pictures/Explore').then((m) => m.ExploreScreen));
export const MovingScreen = lazyScreen(() => import('./MovingScreen').then((m) => m.MovingScreen));
export const BringOverScreen = lazyScreen(() => import('./BringOverScreen').then((m) => m.BringOverScreen));
export const CompaniesScreen = lazyScreen(() => import('./CompaniesScreen').then((m) => m.CompaniesScreen));
export const DueDatesScreen = lazyScreen(() => import('./DueDatesScreen').then((m) => m.DueDatesScreen));
export const ClientsScreen = lazyScreen(() => import('./ClientsScreen').then((m) => m.ClientsScreen));
export const HandingOverScreen = lazyScreen(() => import('./HandingOverScreen').then((m) => m.HandingOverScreen));
export const ProofsScreen = lazyScreen(() => import('./ProofsScreen').then((m) => m.ProofsScreen));
export const ModelUseScreen = lazyScreen(() => import('./ModelUseScreen').then((m) => m.ModelUseScreen));
export const TasksSection = lazyScreen(() => import('./TasksSection').then((m) => m.TasksSection));
export const WorkSection = lazyScreen(() => import('./WorkSection').then((m) => m.WorkSection));
export const ProcessesSection = lazyScreen(() => import('./ProcessesSection').then((m) => m.ProcessesSection));
export const ContractsSection = lazyScreen(() => import('./ContractsSection').then((m) => m.ContractsSection));
export const PlatformSection = lazyScreen(() => import('./PlatformSection').then((m) => m.PlatformSection));
export const WorkspacesSection = lazyScreen(() => import('./WorkspacesSection').then((m) => m.WorkspacesSection));
export const ReviewSection = lazyScreen(() => import('./ReviewSection').then((m) => m.ReviewSection));
export const XosSection = lazyScreen(() => import('./XosSection').then((m) => m.XosSection));
export const LibraryScreen = lazyScreen(() => import('./LibraryScreen').then((m) => m.LibraryScreen));
export const AuditScreen = lazyScreen(() => import('./AuditScreen').then((m) => m.AuditScreen));
export const SettingsScreen = lazyScreen(() => import('./SettingsScreen').then((m) => m.SettingsScreen));
export const ChatScreen = lazyScreen(() => import('./ChatScreen').then((m) => m.ChatScreen));
export const WorkflowEditor = lazyScreen(() => import('./WorkflowScreen').then((m) => m.WorkflowEditor));
export const CreateXo = lazyScreen(() => import('./CreateXo').then((m) => m.CreateXo));
export const XoInspector = lazyScreen(() => import('./XoInspector').then((m) => m.XoInspector));
