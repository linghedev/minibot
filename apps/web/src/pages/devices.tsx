/**
 * 设备页的数据入口。设备管理查询只在所属成员选中设备时发出，配对码由对话框持有。
 * 连接换代或登录身份变化时卸载管理界面，清除正在显示的私有信息。
 */
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Api } from "@minibot/protocol/api";
import { Loading, Page } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { api } from "#lib/api.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import {
  deviceChange,
  type DeviceConnection,
  deviceQueries,
  refreshDeviceQueries,
} from "#lib/devices/queries.ts";
import { errorText } from "#lib/errors.ts";
import { useDeviceConnection } from "#lib/live/live.ts";
import { machineQueries } from "#lib/machines/queries.ts";
import { routineQueries } from "#lib/routines/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { DeviceGrantDialog, type GrantChoices } from "#views/devices/grant-form.tsx";
import { DevicesView } from "#views/devices/index.tsx";
import { DeviceManagement, type OwnedDevice } from "#views/devices/manage.tsx";

function ServerDeviceManagement({
  connection,
  device,
  close,
}: {
  connection: DeviceConnection;
  device: OwnedDevice;
  close: () => void;
}) {
  const client = useQueryClient();
  const [botId, setBotId] = useState("");
  const { memberId } = connection;
  const { id } = device;
  const params = { id };
  const bots = useQuery(botQueries.list());
  const machines = useQuery(machineQueries.list());
  const chats = useQuery(chatQueries.list());
  const members = useQuery(accountQueries.members());
  const settings = useQuery(settingsQueries.settings());
  const grants = useQuery(deviceQueries.grants(memberId, id));
  const records = useQuery(deviceQueries.records(memberId, id));
  const routines = useQuery({ ...routineQueries.list(botId), enabled: Boolean(botId) });
  const grantSources = [bots, chats, members, settings];
  const failed = grantSources.find((source) => source.isError);
  const choices: GrantChoices | undefined =
    bots.data && chats.data && members.data && settings.data && !failed
      ? {
          bots: bots.data,
          machines: machines.data ?? [],
          chats: chats.data,
          members: members.data,
          ownerId: memberId,
          defaultModel: settings.data.defaultModel,
          routines: {
            data: botId && !routines.isError ? routines.data : undefined,
            error: routines.isError ? errorText(routines.error) : undefined,
            onRetry: () => void routines.refetch(),
          },
        }
      : undefined;
  const routineBots = new Set([
    ...(grants.data ?? []).flatMap((grant) => (grant.kind === "routine" ? [grant.botId] : [])),
    ...(records.data ?? []).flatMap((record) => (record.routineId ? [record.botId] : [])),
  ]);
  const routineLists = useQueries({
    queries: (bots.data ?? [])
      .filter((bot) => routineBots.has(bot.id))
      .map((bot) => routineQueries.list(bot.id)),
  });
  const availableRoutines = new Map(
    routineLists.flatMap(({ data }) =>
      (data ?? []).map((routine) => [routine.id, routine.name] as const),
    ),
  );

  const update = async (body: Api["PATCH /api/devices/:id"]["body"]) => {
    try {
      await deviceChange(client, connection, (request) =>
        api("PATCH /api/devices/:id", { ...request, params, body }),
      );
    } finally {
      if (!connection.signal.aborted) {
        await refreshDeviceQueries(client, deviceQueries.scope(memberId));
        void client.invalidateQueries({ queryKey: routineQueries.all() });
      }
    }
  };
  const unpair = async () => {
    await deviceChange(client, connection, (request) =>
      api("DELETE /api/devices/:id", { ...request, params }),
    );
    close();
    client.removeQueries({ queryKey: [...deviceQueries.scope(memberId), id] });
    await refreshDeviceQueries(client, deviceQueries.scope(memberId));
    void client.invalidateQueries({ queryKey: routineQueries.all() });
  };

  return (
    <DeviceManagement
      device={device}
      serverUrl={settings.data?.serverUrl}
      bots={bots.data ?? []}
      machines={machines.data ?? []}
      chats={chats.data ?? []}
      members={members.data ?? []}
      routineNames={availableRoutines}
      grants={{
        data: grants.data,
        error: grants.isError ? errorText(grants.error) : undefined,
        onRetry: () => void grants.refetch(),
      }}
      records={{
        data: records.data,
        error: records.isError ? errorText(records.error) : undefined,
        onRetry: () => void records.refetch(),
      }}
      addGrant={
        <DeviceGrantDialog
          device={device}
          choices={{
            data: choices,
            error: failed && errorText(failed.error),
            onRetry: () => {
              for (const source of grantSources) if (source.isError) void source.refetch();
            },
          }}
          onBot={setBotId}
          onGrant={async (body) => {
            await deviceChange(client, connection, (request) =>
              api("POST /api/devices/:id/grants", { ...request, params, body }),
            );
            await refreshDeviceQueries(client, deviceQueries.grants(memberId, id).queryKey);
            void client.invalidateQueries({ queryKey: routineQueries.all() });
          }}
        />
      }
      onUpdate={update}
      onUnpair={unpair}
      onRevoke={async (grantId) => {
        await deviceChange(client, connection, (request) =>
          api("DELETE /api/devices/:id/grants/:grantId", { ...request, params: { id, grantId } }),
        );
        await refreshDeviceQueries(client, deviceQueries.grants(memberId, id).queryKey);
        void client.invalidateQueries({ queryKey: routineQueries.all() });
      }}
    />
  );
}

function ConnectedDevices({ connection }: { connection: DeviceConnection }) {
  const client = useQueryClient();
  const devices = useQuery(deviceQueries.list(connection.memberId));
  return (
    <DevicesView
      source={{
        data: devices.data,
        error: devices.isError ? errorText(devices.error) : undefined,
        onRetry: () => void devices.refetch(),
      }}
      onPair={() =>
        deviceChange(client, connection, (request) => api("POST /api/devices/pair", request))
      }
      renderManagement={(device, close) => (
        <ServerDeviceManagement connection={connection} device={device} close={close} />
      )}
    />
  );
}

/** 正式设备页。重连时重新核对成员，设备的私有界面按连接重新挂载。 */
export function DevicesPage() {
  const connection = useDeviceConnection();
  const session = useQuery(accountQueries.session());
  if (
    !connection ||
    session.data?.state !== "signedIn" ||
    connection.memberId !== session.data.member.id
  )
    return (
      <Page title="设备">
        <Loading label="正在连接并核对账号" />
      </Page>
    );
  return <ConnectedDevices key={connection.generation} connection={connection} />;
}
