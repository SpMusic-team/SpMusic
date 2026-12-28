use super::{
    runtime::AudioRuntime,
    types::{AudioPlaybackPhase, AudioTransportTarget},
};

#[derive(Debug, Default, Clone, Copy, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum CallMode {
    #[default]
    Ignore,
    Lower,
    Pause,
}

#[derive(Debug, Default, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Policy {
    pause_locked: bool,
    resume_unlocked: bool,
    call: CallMode,
    percent: u8,
}

#[derive(Debug)]
pub(crate) enum Event {
    Policy(Policy),
    Locked(bool),
    Calling(bool),
}

#[derive(Default)]
pub(super) struct Interruptions {
    policy: Policy,
    locked: bool,
    calling: bool,
    resume_generation: Option<u64>,
}

#[derive(PartialEq, Debug)]
enum Action {
    Pause,
    Resume,
    None,
}

impl Interruptions {
    pub(super) fn cancel_resume(&mut self) {
        self.resume_generation = None;
    }

    fn blocked(&self) -> bool {
        (self.locked && self.policy.pause_locked)
            || (self.calling && self.policy.call == CallMode::Pause)
    }

    fn gain(&self) -> f32 {
        if self.calling && self.policy.call == CallMode::Lower {
            self.policy.percent.min(100) as f32 / 100.0
        } else {
            1.0
        }
    }

    fn update(
        &mut self,
        event: Event,
        generation: Option<u64>,
        phase: AudioPlaybackPhase,
    ) -> Action {
        let blocked = self.blocked();
        let was_locked = self.locked && self.policy.pause_locked;
        match event {
            Event::Policy(p) => self.policy = p,
            Event::Locked(active) => self.locked = active,
            Event::Calling(active) => self.calling = active,
        }
        if was_locked
            && !(self.locked && self.policy.pause_locked)
            && (!self.policy.resume_unlocked || !self.policy.pause_locked)
        {
            self.cancel_resume();
        }
        if !blocked && self.blocked() && phase == AudioPlaybackPhase::Playing {
            self.resume_generation = generation;
            return Action::Pause;
        }
        if blocked && !self.blocked() {
            let owner = self.resume_generation.take();
            if owner.is_some() && owner == generation && phase == AudioPlaybackPhase::Paused {
                return Action::Resume;
            }
        }
        Action::None
    }

    pub(super) fn handle(&mut self, event: Event, runtime: &mut AudioRuntime) -> bool {
        let state = runtime.get_state();
        // A fade to pause already belongs to the user.
        let phase = if state
            .transport_transition
            .is_some_and(|t| t.target == AudioTransportTarget::Paused)
        {
            AudioPlaybackPhase::Paused
        } else {
            state.phase
        };
        let action = self.update(event, state.generation, phase);
        runtime.set_communication_gain(self.gain());
        let result = match action {
            Action::Pause => runtime.pause(),
            Action::Resume => runtime.play(None),
            Action::None => return false,
        };
        if let Err(error) = result {
            self.cancel_resume();
            tracing::warn!(?error, "system playback interruption failed");
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use AudioPlaybackPhase::{Paused, Playing};
    use Event::{Calling, Locked};
    fn player() -> Interruptions {
        Interruptions {
            policy: Policy {
                pause_locked: true,
                resume_unlocked: true,
                call: CallMode::Pause,
                percent: 25,
            },
            ..Default::default()
        }
    }
    #[test]
    fn overlapping_interruptions_resume_once() {
        let mut p = player();
        assert_eq!(p.update(Locked(true), Some(4), Playing), Action::Pause);
        assert_eq!(p.update(Calling(true), Some(4), Paused), Action::None);
        assert_eq!(p.update(Locked(false), Some(4), Paused), Action::None);
        assert_eq!(p.update(Calling(false), Some(4), Paused), Action::Resume);
        assert_eq!(p.update(Calling(false), Some(4), Paused), Action::None);
    }
    #[test]
    fn respects_manual_pause_track_changes_and_disabled_resume() {
        for case in 0..4 {
            let mut p = player();
            p.update(
                Locked(true),
                Some(2),
                if case == 0 { Paused } else { Playing },
            );
            if case == 1 {
                p.cancel_resume();
            }
            if case == 2 {
                p.policy.resume_unlocked = false;
            }
            assert_eq!(
                p.update(Locked(false), Some(if case == 3 { 3 } else { 2 }), Paused),
                Action::None
            );
        }
    }
    #[test]
    fn communication_gain_follows_policy_without_changing_player_volume() {
        let mut p = player();
        let mut runtime = AudioRuntime::default();
        p.policy.call = CallMode::Lower;
        p.handle(Calling(true), &mut runtime);
        assert_eq!(p.gain(), 0.25);
        assert_eq!(runtime.get_state().volume, 1.0);
        p.handle(
            Event::Policy(Policy {
                percent: 0,
                ..p.policy
            }),
            &mut runtime,
        );
        assert_eq!(p.gain(), 0.0);
        p.handle(Calling(false), &mut runtime);
        assert_eq!(p.gain(), 1.0);
    }
}
