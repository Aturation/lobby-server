const WebSocket = require('ws');
const wss = new WebSocket.Server({ port: process.env.PORT || 8080 });

// rooms[code] = { host: ws, phase: 'lobby', teamCount: 2, players: [ {id, name, team, finishedTime, deaths, wareHp, ws} ] }
const rooms = {};

wss.on('connection', (ws) => {
    ws.on('message', (message) => {
        const data = JSON.parse(message);

        // 1. Handy erstellt Raum
        if (data.action === 'create_room') {
            const code = Math.random().toString(36).substring(2, 6).toUpperCase();
            rooms[code] = { host: ws, phase: 'lobby', teamCount: 2, players: [] };
            ws.roomCode = code;
            ws.isHost = true;
            ws.send(JSON.stringify({ action: 'room_created', code: code }));
        }

        // 2. iPad/Laptop tritt Raum bei (prüft Code, ob Lobby noch offen ist & doppelte Namen!)
        else if (data.action === 'join_room') {
            const room = rooms[data.code];
            if (!room) {
                ws.send(JSON.stringify({ action: 'join_error', message: 'Raum existiert nicht!' }));
                return;
            }
            if (room.phase !== 'lobby') {
                ws.send(JSON.stringify({ action: 'join_error', message: 'Runde läuft bereits!' }));
                return;
            }

            const nameTaken = room.players.some(p => p.name.toLowerCase() === data.name.trim().toLowerCase());
            if (nameTaken) {
                ws.send(JSON.stringify({ action: 'join_error', message: 'Name schon vergeben!' }));
            } else {
                const player = {
                    id: Date.now().toString() + Math.random().toString().slice(2, 5),
                    name: data.name.trim(),
                    team: 0,
                    finishedTime: null,
                    deaths: 0,
                    wareHp: 100,
                    ws: ws
                };
                room.players.push(player);
                ws.roomCode = data.code;
                ws.playerId = player.id;
                ws.send(JSON.stringify({ action: 'joined_success', myId: player.id }));
                broadcastRoom(data.code);
            }
        }

        // 3. Handy schickt alle in den Kästchen-Raum -> Raum für neue Spieler sperren!
        else if (data.action === 'goto_team_select' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                room.phase = 'team_select';
                room.teamCount = data.teamCount;
                room.players.forEach(p => {
                    p.team = 0;
                    p.finishedTime = null;
                    p.deaths = 0;
                    p.wareHp = 100;
                });
                broadcastAll(ws.roomCode, { action: 'phase_team_select', teamCount: room.teamCount });
            }
        }

        // 4. Spieler betritt oder verlässt ein Kästchen
        else if (data.action === 'set_my_team') {
            const room = rooms[ws.roomCode];
            if (room) {
                const player = room.players.find(p => p.id === ws.playerId);
                if (player) player.team = data.team;
                broadcastRoom(ws.roomCode);
            }
        }

        // 5. Handy startet das Rennen
        else if (data.action === 'start_race' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                room.phase = 'racing';
                broadcastAll(ws.roomCode, { action: 'phase_start_race' });
            }
        }

        // 6. Bewegung & Welt-Objekte (Host erhält IMMER alle Live-Bewegungen!)
        else if (data.action === 'world_sync') {
            const room = rooms[ws.roomCode];
            if (!room) return;
            const sender = room.players.find(p => p.id === ws.playerId);
            if (!sender) return;

            data.senderId = ws.playerId;
            const msg = JSON.stringify(data);

            if (room.host && room.host !== ws) {
                room.host.send(msg);
            }

            room.players.forEach(p => {
                if (p.ws === ws) return;
                if (!data.inGame || (p.team === sender.team && p.team > 0)) {
                    p.ws.send(msg);
                }
            });
        }

        // 7. Team hat alle Levels geschafft (speichert Zeit, Tode & Rest-HP + schickt Host & Team in End-Lobby!)
        else if (data.action === 'team_finished') {
            const room = rooms[ws.roomCode];
            if (!room) return;
            const sender = room.players.find(p => p.id === ws.playerId);
            if (!sender) return;

            room.players.forEach(p => {
                if (p.team === sender.team && p.finishedTime === null) {
                    p.finishedTime = data.time;
                    p.deaths = data.deaths;
                    p.wareHp = data.hp;
                }
            });

            // Fertiges Team UND den Host in die End-Lobby schicken
            const endMsg = JSON.stringify({ action: 'phase_end_lobby' });
            if (room.host) room.host.send(endMsg);
            room.players.forEach(p => {
                if (p.team === sender.team) p.ws.send(endMsg);
            });

            // Spielerliste sofort aktualisieren, damit der Team-Zähler beim Host hochzählt!
            broadcastRoom(ws.roomCode);

            const activePlayers = room.players.filter(p => p.team > 0);
            const allFinished = activePlayers.every(p => p.finishedTime !== null);
            if (allFinished) {
                broadcastAll(ws.roomCode, { action: 'all_teams_finished' });
            }
        }

        // 7b. Host startet die Siegerehrung für alle gleichzeitig
        else if (data.action === 'start_evaluation' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                broadcastAll(ws.roomCode, { action: 'show_evaluation' });
            }
        }

        // 8. Handy holt alle zurück in die Anfangslobby -> Raum wieder öffnen!
        else if (data.action === 'back_to_lobby' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                room.phase = 'lobby';
                room.players.forEach(p => {
                    p.team = 0;
                    p.finishedTime = null;
                    p.deaths = 0;
                    p.wareHp = 100;
                });
                broadcastRoom(ws.roomCode);
                broadcastAll(ws.roomCode, { action: 'phase_lobby' });
            }
        }
    });

    // Wenn ein Spieler oder der Host die Verbindung trennt / das Spiel schließt
    ws.on('close', () => {
        const code = ws.roomCode;
        const room = rooms[code];
        if (!room) return;

        if (ws.isHost) {
            room.players.forEach(p => {
                p.ws.send(JSON.stringify({ action: 'room_closed' }));
            });
            delete rooms[code];
            console.log(`Raum ${code} geschlossen (Host hat verlassen).`);
        } else {
            room.players = room.players.filter(p => p.id !== ws.playerId);
            broadcastRoom(code);
        }
    });
});

function broadcastRoom(code) {
    const room = rooms[code];
    if (!room) return;
    const list = room.players.map(p => ({
        id: p.id,
        name: p.name,
        team: p.team,
        finishedTime: p.finishedTime,
        deaths: p.deaths,
        wareHp: p.wareHp
    }));
    broadcastAll(code, { action: 'update_players', players: list });
}

function broadcastAll(code, obj) {
    const room = rooms[code];
    if (!room) return;
    const msg = JSON.stringify(obj);
    if (room.host) room.host.send(msg);
    room.players.forEach(p => p.ws.send(msg));
}

console.log('Server läuft auf Port 8080...');
