#pragma once

#include <zNetwork/HttpConnection.h>


// HTTP for the engine (synchronization, and the Action Invoker's Network actions), made with the
// browser's fetch. The page that the engine is on can only reach servers that allow requests from it
// (CORS); a host can take over the requests with its http.request method, for example to send them
// through a server of its own.

class WasmHttpConnection : public HttpConnection
{
public:
    HttpResponse Request(const HttpRequest& request) override;

    std::shared_ptr<SyncListener> GetSharedSyncListener() override { return m_syncListener; }
    void SetSyncListener(std::shared_ptr<SyncListener> sync_listener) override { m_syncListener = std::move(sync_listener); }

private:
    std::shared_ptr<SyncListener> m_syncListener;
};
