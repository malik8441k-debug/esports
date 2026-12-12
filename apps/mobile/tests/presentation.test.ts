import { describe, expect, it } from 'vitest';
import {
  canShowTournamentJoinAction,
  getGameAvailabilityPresentation,
  getOpenSlotsLabel,
  getPrizeStatusLabel,
  getTournamentStatusPresentation,
} from '../src/lib/presentation';

describe('mobile presentation & approval gating helpers', () => {
  it('never allows tournament join button for Candidate, Under review, or Unavailable games', () => {
    expect(getGameAvailabilityPresentation('Candidate').canShowJoinButton).toBe(false);
    expect(getGameAvailabilityPresentation('Under review').canShowJoinButton).toBe(false);
    expect(getGameAvailabilityPresentation('Unavailable').canShowJoinButton).toBe(false);
    expect(getGameAvailabilityPresentation('Available').canShowJoinButton).toBe(true);
  });

  it('disables tournament join when game is unapproved or capacity is full', () => {
    expect(
      canShowTournamentJoinAction({
        gameAvailabilityState: 'Candidate',
        status: 'registration_open',
        capacity: 16,
        registeredCount: 4,
      }),
    ).toBe(false);

    expect(
      canShowTournamentJoinAction({
        gameAvailabilityState: 'Available',
        status: 'registration_open',
        capacity: 16,
        registeredCount: 16,
      }),
    ).toBe(false);

    expect(
      canShowTournamentJoinAction({
        gameAvailabilityState: 'Available',
        status: 'registration_open',
        capacity: 16,
        registeredCount: 10,
      }),
    ).toBe(true);
  });

  it('formats slots, tournament statuses, and prize commitment labels clearly', () => {
    expect(getOpenSlotsLabel({ capacity: 16, registeredCount: 12 })).toBe('4/16 slots open');
    expect(getTournamentStatusPresentation('check_in').label).toBe('Check-In Open');
    expect(getPrizeStatusLabel('paid_externally').label).toBe('Prize: Paid Externally');
  });
});
