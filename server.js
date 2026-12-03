const WebSocket = require('ws');
const wss = new WebSocket.Server({ port: process.env.PORT || 8080 });

// rooms[code] = { host: ws, teamCount: 2, players: [ {id, name, team, finishedTime, ws} ] }
const rooms = {};

wss.on('connection', (ws) => {
    ws.on('message', (message) => {
        const data = JSON.parse(message);

        // 1. Handy erstellt Raum
        if (data.action === 'create_room') {
            const code = Math.random().toString(36).substring(2, 6).toUpperCase();
            rooms[code] = { host: ws, teamCount: 2, players: [] };
            ws.roomCode = code;
            ws.isHost = true;
            ws.send(JSON.stringify({ action: 'room_created', code: code }));
        }

        // 2. iPad tritt Raum bei (inklusive Prüfung, ob der Code existiert!)
                // 2. iPad tritt Raum bei (inklusive Prüfung auf Code & doppelte Namen!)
        else if (data.action === 'join_room') {
            const room = rooms[data.code];
            if (room) {
                // Prüfen, ob schon ein Spieler im Raum denselben Namen hat (Groß-/Kleinschreibung egal)
                const nameTaken = room.players.some(p => p.name.toLowerCase() === data.name.trim().toLowerCase());
                
                if (nameTaken) {
                    ws.send(JSON.stringify({ action: 'join_error', message: 'Name schon vergeben!' }));
                } else {
                    const player = { id: Date.now().toString() + Math.random().toString().slice(2,5), name: data.name.trim(), team: 0, finishedTime: null, ws: ws };
                    room.players.push(player);
                    ws.roomCode = data.code;
                    ws.playerId = player.id;
                    ws.send(JSON.stringify({ action: 'joined_success', myId: player.id }));
                    broadcastRoom(data.code);
                }
            } else {
                ws.send(JSON.stringify({ action: 'join_error', message: 'Raum existiert nicht!' }));
            }
        }


        // 3. Handy schickt alle in den Kästchen-Raum (mit X Kästchen)
        else if (data.action === 'goto_team_select' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                room.teamCount = data.teamCount;
                room.players.forEach(p => { p.team = 0; p.finishedTime = null; });
                broadcastAll(ws.roomCode, { action: 'phase_team_select', teamCount: room.teamCount });
            }
        }

        // 4. Spieler betritt oder verlässt ein Kästchen im Team-Raum
        else if (data.action === 'set_my_team') {
            const room = rooms[ws.roomCode];
            if (room) {
                const player = room.players.find(p => p.id === ws.playerId);
                if (player) player.team = data.team;
                broadcastRoom(ws.roomCode);
            }
        }

        // 5. Handy startet das 3-Level-Rennen
        else if (data.action === 'start_race' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                broadcastAll(ws.roomCode, { action: 'phase_start_race' });
            }
        }

        // 6. Bewegung & Welt-Objekte (Kisten, Schalter, Levelwechsel)
        else if (data.action === 'world_sync') {
            const room = rooms[ws.roomCode];
            if (!room) return;
            const sender = room.players.find(p => p.id === ws.playerId);
            if (!sender) return;

            data.senderId = ws.playerId;
            const msg = JSON.stringify(data);

            // Auch an den Host (Handy) schicken, damit du die Spieler in der Lobby siehst!
            if (room.host && room.host !== ws && !data.inGame) {
                room.host.send(msg);
            }

            room.players.forEach(p => {
                if (p.ws === ws) return;
                if (!data.inGame || (p.team === sender.team && p.team > 0)) {
                    p.ws.send(msg);
                }
            });
        }

        // 7. Ein Team hat alle 3 Levels geschafft
        else if (data.action === 'team_finished') {
            const room = rooms[ws.roomCode];
            if (!room) return;
            const sender = room.players.find(p => p.id === ws.playerId);
            if (!sender) return;

            room.players.forEach(p => {
                if (p.team === sender.team && p.finishedTime === null) {
                    p.finishedTime = data.time;
                }
            });

            const endMsg = JSON.stringify({ action: 'phase_end_lobby' });
            room.players.forEach(p => {
                if (p.team === sender.team) p.ws.send(endMsg);
            });

            const activePlayers = room.players.filter(p => p.team > 0);
            const allFinished = activePlayers.every(p => p.finishedTime !== null);
            if (allFinished) {
                broadcastRoom(ws.roomCode);
                broadcastAll(ws.roomCode, { action: 'all_teams_finished' });
            }
        }

        // 8. Handy holt alle zurück in die Anfangslobby
        else if (data.action === 'back_to_lobby' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                room.players.forEach(p => { p.team = 0; p.finishedTime = null; });
                broadcastRoom(ws.roomCode);
                broadcastAll(ws.roomCode, { action: 'phase_lobby' });
            }
        }
    });
});

function broadcastRoom(code) {
    const room = rooms[code];
    if (!room) return;
    const list = room.players.map(p => ({ id: p.id, name: p.name, team: p.team, finishedTime: p.finishedTime }));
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
