-- Version-controlled Realtime broadcast triggers for live play rooms and room chat.
--
-- Context (2026-12-09 Vercel & game-state audit):
--   - playStore.svelte.ts listens on `room:<CODE>` for:
--       1. `sync` `{ revision, status }` — triggers a targeted GET /view only when
--          `revision > currentRevision` (eliminating self-echo and allowing backup
--          polls to drop from 3s to 25s conditional 304 checks).
--       2. `chat` `{ id }` — triggers an immediate incremental GET /chat (eliminating
--          the old unconditional 2-second chat poll).
--   - Previously no migration in `supabase/migrations/` defined these triggers.
--   - Both trigger functions check `to_regprocedure('realtime.send(jsonb,text,text,boolean)')`
--     so bare local Postgres test databases without Supabase Realtime still apply cleanly.

create or replace function arc_spirits_2d.broadcast_room_revision()
returns trigger
language plpgsql
security definer
set search_path = arc_spirits_2d, public
as $$
begin
	if tg_op = 'UPDATE'
		and new.revision is not distinct from old.revision
		and new.status is not distinct from old.status then
		return new;
	end if;
	if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
		begin
			perform realtime.send(
				jsonb_build_object(
					'revision', new.revision,
					'status', new.status,
					'roomCode', new.room_code
				),
				'sync',
				'room:' || new.room_code,
				false
			);
		exception
			when others then null;
		end;
	end if;
	return new;
end
$$;

-- Replace any manually-created legacy trigger so updates never double-broadcast.
drop trigger if exists trg_broadcast_play_session_sync on arc_spirits_2d.play_game_sessions;
drop trigger if exists play_game_sessions_broadcast_revision on arc_spirits_2d.play_game_sessions;
create trigger play_game_sessions_broadcast_revision
	after insert or update on arc_spirits_2d.play_game_sessions
	for each row execute function arc_spirits_2d.broadcast_room_revision();

create or replace function arc_spirits_2d.broadcast_room_chat()
returns trigger
language plpgsql
security definer
set search_path = arc_spirits_2d, public
as $$
declare
	v_room_code text;
begin
	if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
		select s.room_code into v_room_code
			from arc_spirits_2d.play_game_sessions s
			where s.id = new.session_id;
		if v_room_code is not null then
			begin
				perform realtime.send(
					jsonb_build_object('id', new.id),
					'chat',
					'room:' || v_room_code,
					false
				);
			exception
				when others then null;
			end;
		end if;
	end if;
	return new;
end
$$;

do $$
begin
	if to_regclass('arc_spirits_2d.play_session_messages') is not null then
		execute 'drop trigger if exists play_session_messages_broadcast_chat on arc_spirits_2d.play_session_messages';
		execute 'create trigger play_session_messages_broadcast_chat after insert on arc_spirits_2d.play_session_messages for each row execute function arc_spirits_2d.broadcast_room_chat()';
	end if;
end
$$;
