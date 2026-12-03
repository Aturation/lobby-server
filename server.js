const WebSocket = require('ws');
const wss = new WebSocket.Server({ port: process.env.PORT || 8080 });

// Speichert alle Räume: { "ABCD": { host: ws, players: [ {id, name, team, ws} ] } }
const rooms = {};

wss.on('connection', (ws) => {
    ws.on('message', (message) => {
        const data = JSON.parse(message);

        // 1. Handy erstellt einen Raum
        if (data.action === 'create_room') {
            const code = Math.random().toString(36).substring(2, 6).toUpperCase();
            rooms[code] = { host: ws, players: [] };
            ws.roomCode = code;
            ws.isHost = true;
            ws.send(JSON.stringify({ action: 'room_created', code: code }));
        }

        // 2. iPad tritt einem Raum bei
        else if (data.action === 'join_room') {
            const room = rooms[data.code];
            if (room) {
                const player = { id: Date.now().toString() + Math.random().toString().slice(2,5), name: data.name, team: 0, finishedTime: null, ws: ws };
                room.players.push(player);
                ws.roomCode = data.code;
                ws.playerId = player.id;
                ws.send(JSON.stringify({ action: 'joined_success', myId: player.id }));
                broadcastRoom(data.code);
            } else {
                // NEU: Fehlermeldung zurückschicken, wenn der Raum nicht existiert!
                ws.send(JSON.stringify({ action: 'join_error', message: 'Raum existiert nicht!' }));
            }
        }


        // 3. Handy teilt Spieler einem Team zu
        else if (data.action === 'set_team' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                const player = room.players.find(p => p.id === data.playerId);
                if (player) player.team = data.team;
                broadcastLobby(ws.roomCode);
            }
        }

        // 4. Handy startet das Spiel
        else if (data.action === 'start_game' && ws.isHost) {
            const room = rooms[ws.roomCode];
            if (room) {
                const msg = JSON.stringify({ action: 'game_started' });
                room.host.send(msg);
                room.players.forEach(p => p.ws.send(msg));
            }
        }
    });
});

// Sendet die aktuelle Spieler- & Teamliste an Handy und alle iPads
function broadcastLobby(code) {
    const room = rooms[code];
    if (!room) return;
    const playerList = room.players.map(p => ({ id: p.id, name: p.name, team: p.team }));
    const msg = JSON.stringify({ action: 'update_lobby', players: playerList });
    
    room.host.send(msg);
    room.players.forEach(p => p.ws.send(msg));
}

console.log('Server läuft auf Port 8080...');
