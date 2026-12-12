import type {
  GameAvailabilityState,
  PrizeStatus,
  TournamentState,
  TournamentSummary,
} from '@khelsetu/shared';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function getGameAvailabilityPresentation(state: GameAvailabilityState): {
  label: string;
  tone: BadgeTone;
  canShowJoinButton: boolean;
} {
  switch (state) {
    case 'Available':
      return { label: 'Available', tone: 'success', canShowJoinButton: true };
    case 'Candidate':
      return { label: 'Candidate', tone: 'warning', canShowJoinButton: false };
    case 'Under review':
      return { label: 'Under review', tone: 'info', canShowJoinButton: false };
    case 'Unavailable':
    default:
      return { label: 'Unavailable', tone: 'danger', canShowJoinButton: false };
  }
}

export function getTournamentStatusPresentation(status: TournamentState): {
  label: string;
  tone: BadgeTone;
} {
  switch (status) {
    case 'live':
      return { label: 'LIVE', tone: 'success' };
    case 'check_in':
      return { label: 'Check-In Open', tone: 'warning' };
    case 'registration_open':
      return { label: 'Registration Open', tone: 'info' };
    case 'results_pending':
      return { label: 'Results Pending', tone: 'warning' };
    case 'completed':
      return { label: 'Completed', tone: 'neutral' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'danger' };
    case 'abandoned':
      return { label: 'Abandoned', tone: 'danger' };
    case 'registration_closed':
      return { label: 'Reg Closed', tone: 'neutral' };
    case 'published':
      return { label: 'Published', tone: 'info' };
    default:
      return { label: 'Draft', tone: 'neutral' };
  }
}

export function getPrizeStatusLabel(status: PrizeStatus | 'none'): {
  label: string;
  tone: BadgeTone;
} {
  switch (status) {
    case 'planned':
      return { label: 'Prize: Planned', tone: 'info' };
    case 'secured':
      return { label: 'Prize: Secured', tone: 'success' };
    case 'eligible':
      return { label: 'Prize: Eligible', tone: 'success' };
    case 'paid_externally':
      return { label: 'Prize: Paid Externally', tone: 'success' };
    case 'under_review':
      return { label: 'Prize: Under Review', tone: 'warning' };
    case 'failed':
      return { label: 'Prize: Failed', tone: 'danger' };
    default:
      return { label: 'No Prize Pool', tone: 'neutral' };
  }
}

export function getOpenSlotsLabel(t: Pick<TournamentSummary, 'capacity' | 'registeredCount'>): string {
  const open = Math.max(0, t.capacity - t.registeredCount);
  return `${open}/${t.capacity} slots open`;
}

export function canShowTournamentJoinAction(
  t: Pick<TournamentSummary, 'gameAvailabilityState' | 'status' | 'capacity' | 'registeredCount'>,
): boolean {
  return (
    t.gameAvailabilityState === 'Available' &&
    t.status === 'registration_open' &&
    t.registeredCount < t.capacity
  );
}
