#include "StdAfx.h"
#include "WasmHtmlMapUI.h"
#include "Host.h"
#include "WasmApplicationInterface.h"
#include <zToolsO/RaiiHelpers.h>


namespace
{
    std::string MapArguments(const int map_id, const std::function<void(JsonWriter&)>& callback = { })
    {
        return WebHost::Arguments(
            [&](JsonWriter& json_writer)
            {
                json_writer.Write("mapId", map_id);

                if( callback )
                    callback(json_writer);
            });
    }
}


WasmHtmlMapUI::WasmHtmlMapUI(cs::non_null_shared_or_raw_ptr<const MappingProperties> mapping_properties)
    :   HtmlMapUI(std::move(mapping_properties)),
        m_mapId(WasmApplicationInterface::GetInstance().RegisterMap(this)),
        m_showing(false),
        m_waitingForMapEvent(false)
{
}


WasmHtmlMapUI::~WasmHtmlMapUI()
{
    if( m_showing )
        WebHost::TryCall("map.hide", MapArguments(m_mapId));

    WasmApplicationInterface::GetInstance().UnregisterMap(m_mapId);
}


void WasmHtmlMapUI::NotifyClosed()
{
    const bool was_showing = m_showing;
    m_showing = false;

    // logic that is waiting for an event on a map that the user closed is told that it was closed
    if( was_showing && m_waitingForMapEvent )
        NotifyEvent(EventCode::MapClosed);

    WebHost::Signal();
}


void WasmHtmlMapUI::NotifyWebMessageReceived(const std::string_view message_sv)
{
    OnWebMessageReceived(message_sv);
}


bool WasmHtmlMapUI::Show()
{
    if( !m_showing )
    {
        // The host loads the page of the map in a frame. What logic has set up on the map so far is sent
        // to the page when it reports that it has loaded (HtmlMapUI::OnWebMessageReceived); a message
        // posted before then is kept by the host until the page can receive it.
        WebHost::Request("map.show", MapArguments(m_mapId,
            [&](JsonWriter& json_writer)
            {
                json_writer.Write("url", GetUrlOfMapHtml());
            }));

        m_showing = true;
    }

    return true;
}


bool WasmHtmlMapUI::Hide()
{
    if( !m_showing )
        return false;

    WebHost::TryRequest("map.hide", MapArguments(m_mapId));

    m_showing = false;

    return true;
}


bool WasmHtmlMapUI::SaveSnapshot(const std::string& image_file_path)
{
    if( !m_showing )
        return false;

    const JsonNode result = WebHost::Request("map.saveSnapshot", MapArguments(m_mapId,
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("path", image_file_path);
        }));

    return ( !result.IsBoolean() || result.Get<bool>() ) && PortableFunctions::FileIsRegular(image_file_path);
}


IMapUI::MapEvent WasmHtmlMapUI::WaitForEvent()
{
    ASSERT(!m_waitingForMapEvent);
    const RAII::SetValueAndRestoreOnDestruction waiting_modifier(m_waitingForMapEvent, true);

    // the events come from the map page, in other calls into the engine (NotifyWebMessageReceived)
    while( m_mapEvents.empty() )
    {
        if( !m_showing || !WebHost::WaitForSignal(-1) )
        {
            // the map is not there to send an event, or the engine cannot wait for one
            if( m_mapEvents.empty() )
                return MapEvent { EventCode::MapClosed };
        }
    }

    const std::unique_ptr<MapEvent> map_event = std::move(m_mapEvents.front());
    m_mapEvents.pop_front();

    return *map_event;
}


bool WasmHtmlMapUI::IsMapShowing()
{
    return m_showing;
}


void WasmHtmlMapUI::OnPostActionMessage(const SharableString action_message_json)
{
    ASSERT(m_showing);

    WebHost::TryCall("map.postMessage", MapArguments(m_mapId,
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("message", *action_message_json);
        }));
}


void WasmHtmlMapUI::OnNotifyEvent(std::unique_ptr<MapEvent> event)
{
    ASSERT(event != nullptr);

    m_mapEvents.emplace_back(std::move(event));

    WebHost::Signal();
}


void WasmHtmlMapUI::OnSetWindowTitle(const std::string& title)
{
    if( !m_showing )
        return;

    WebHost::TryCall("map.setTitle", MapArguments(m_mapId,
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("title", title);
        }));
}


bool WasmHtmlMapUI::OnShowCurrentLocation()
{
    if( !m_showing )
        return true;

    const std::optional<JsonNode> result = WebHost::TryCall("map.showCurrentLocation", MapArguments(m_mapId));

    return result.has_value() && ( !result->IsBoolean() || result->Get<bool>() );
}


void WasmHtmlMapUI::OnHideCurrentLocation()
{
    HtmlMapUI::OnHideCurrentLocation();

    if( m_showing )
        WebHost::TryCall("map.hideCurrentLocation", MapArguments(m_mapId));
}
