// The harness copies the tagged client's lib/src tree next to this entrypoint.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'src/connection.dart';
import 'src/errors.dart';
import 'src/models.dart';
import 'src/session_api.dart';

void check(bool ok, String message) {
  if (!ok) throw StateError(message);
}

Future<void> main(List<String> args) async {
  final uri = Uri.parse(args[0]);
  final authority = args[1];
  final workspace = args[2];
  final token = stdin.readLineSync()!;
  const marker = 'NQ-IPHONE-OK';
  const prompt = 'Reply with the fixture marker.';
  try {
    final invalid = await DshClient.connect(baseUri: uri, hostHeader: authority, token: 'invalid', startMux: false);
    await invalid.close();
    throw StateError('invalid launch token accepted');
  } on DshHttpException catch (error) {
    check(error.statusCode == 401, 'unexpected rejection: ${error.statusCode}');
  }
  stderr.writeln('invalid token rejected');
  final client = await DshClient.connect(baseUri: uri, hostHeader: authority, token: token);
  try {
    check(await client.connection.checkHealth() == DshHealth.ok, 'cookie health failed');
    final before = await client.listSessions();
    stderr.writeln('authenticated, mux ready, listed ${before.length} sessions');
    final created = await client.createSession(cwd: workspace);
    final id = created.sessionId;
    check((await client.listSessions()).any((s) => s.sessionId == id && s.cwd == workspace), 'session not listed');
    check(!before.any((s) => s.sessionId == id), 'session already existed');
    stderr.writeln('session created');
    final stream = StreamIterator(client.watch(id));
    final deltas = StringBuffer();
    String? settled;
    int? endSeq;
    bool echoed = false;
    try {
      while (await stream.moveNext()) {
        if (stream.current is SessionSnapshotEvent) break;
      }
      check(stream.current is SessionSnapshotEvent, 'missing snapshot');
      final requestId = await client.prompt(id, prompt);
      stderr.writeln('prompt accepted');
      check(requestId.isNotEmpty, 'missing prompt receipt');
      while (await stream.moveNext()) {
        stderr.writeln('event ${stream.current.runtimeType}');
        switch (stream.current) {
          case UserMessageEvent e:
            if (e.isHumanPrompt && e.requestId == requestId && e.message.text == prompt) echoed = true;
          case AssistantChunkEvent(chunk: TextDeltaChunk(:final text)):
            deltas.write(text);
          case AssistantMessageEvent e:
            settled = e.message.text;
          case TurnEndedEvent e:
            check(e.reason.kind == 'completed', 'turn ended: ${e.reason.kind} ${e.reason.error}');
            endSeq = e.seq;
          default:
            break;
        }
        if (endSeq != null) break;
      }
    } finally {
      await stream.cancel();
    }
    check(echoed && endSeq != null, 'missing matching user event or turn/end');
    check(deltas.toString() == marker && settled == marker, 'stream or committed text mismatch: $deltas / $settled');
    final history = await client.history(id, throughSeq: endSeq!);
    check(history.events.whereType<AssistantMessageEvent>().any((e) => e.message.text == marker), 'missing history');
    stdout.writeln(jsonEncode({'wrongToken': 401, 'health': 'ok', 'listed': true, 'snapshot': true,
      'promptEcho': true, 'stream': deltas.toString(), 'assistant': settled, 'turnEnd': 'completed', 'history': true}));
  } finally {
    await client.close();
  }
}
