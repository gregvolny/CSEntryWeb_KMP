#pragma once

#include <zJson/Json.h>


// The engine's side of the bridge to the page that hosts it. The JavaScript side is port/js/host-library.js,
// and docs/ENGINE_HOST_API.md lists the methods that a host provides.
//
// Arguments and results are JSON. A method that the host answers at once is called with Call. A method
// that waits for the page (a dialog, a position fix, a download) is called with CallAndWait, which
// suspends the engine until the host's Promise settles.

namespace WebHost
{
    // thrown when the host reports an error
    class Exception : public CSProException
    {
    public:
        Exception(const std::string& message, bool unsupported, bool canceled)
            :   CSProException(message),
                m_unsupported(unsupported),
                m_canceled(canceled)
        {
        }

        // the host does not provide the method
        bool IsUnsupported() const { return m_unsupported; }

        // the request was aborted
        bool IsCanceled() const { return m_canceled; }

    private:
        bool m_unsupported;
        bool m_canceled;
    };


    // Marks a call from the page into the engine during which the engine may wait for the page.
    // Every exported function that can reach application logic creates one.
    class Task
    {
    public:
        Task();
        ~Task();

        Task(const Task&) = delete;
        Task& operator=(const Task&) = delete;

        // whether the engine is in a call that can be suspended
        static bool CanWait();

    private:
        int m_id;
        int m_previousId;
    };


    // Marks a call from the page into the engine that has to return at once, because the page did not
    // make it as a Promise. While it runs the engine does not wait for the page, even when the call is
    // made while an earlier call is waiting. Every exported function that is not asynchronous creates one.
    class ImmediateCall
    {
    public:
        ImmediateCall();
        ~ImmediateCall();

        ImmediateCall(const ImmediateCall&) = delete;
        ImmediateCall& operator=(const ImmediateCall&) = delete;

    private:
        int m_previousId;
    };


    bool Has(const char* method);

    // Call is for a method that the host answers at once. CallAndWait is for one that the host may answer
    // with a Promise; it throws if the engine cannot wait in the call that it is in. Request waits when
    // the engine can and otherwise takes the answer only if the host has it at once, which suits a
    // method that most hosts answer after a user's action but that the engine also uses outside of a
    // call that can wait.
    JsonNode Call(const char* method, std::string_view arguments_json = Json::Text::EmptyObject_sv);
    JsonNode CallAndWait(const char* method, std::string_view arguments_json = Json::Text::EmptyObject_sv);
    JsonNode Request(const char* method, std::string_view arguments_json = Json::Text::EmptyObject_sv);

    // These return nothing when the host does not provide the method or reports an error, for services
    // that the engine can do without.
    std::optional<JsonNode> TryCall(const char* method, std::string_view arguments_json = Json::Text::EmptyObject_sv);
    std::optional<JsonNode> TryCallAndWait(const char* method, std::string_view arguments_json = Json::Text::EmptyObject_sv);
    std::optional<JsonNode> TryRequest(const char* method, std::string_view arguments_json = Json::Text::EmptyObject_sv);

    // Lets the browser paint and run the events that are waiting, then continues. With no milliseconds
    // it returns as soon as the browser has had its turn. Returns false, without waiting, if the engine
    // cannot wait in the call that it is in.
    bool Pause(int milliseconds = 0);

    // Waits until another call into the engine calls Signal, or for the milliseconds given (a negative
    // number waits without limit). Returns false if the time ran out or the engine cannot wait. Every
    // waiter is woken by a signal, so each checks afterwards whether what it waited for has happened.
    bool WaitForSignal(int milliseconds);
    void Signal();

    // creates the JSON object passed as arguments; the callback writes the keys
    template<typename Callback>
    std::string Arguments(Callback&& callback)
    {
        auto json_writer = Json::CreateStringWriter();
        json_writer->BeginObject();
        callback(*json_writer);
        json_writer->EndObject();
        return json_writer->ReleaseString();
    }


    // binary data that the host gives to the engine, such as the body of an HTTP response
    class Blob
    {
    public:
        explicit Blob(int id);
        ~Blob();

        Blob(const Blob&) = delete;
        Blob& operator=(const Blob&) = delete;

        size_t GetSize() const { return m_size; }
        size_t Read(void* buffer, size_t offset, size_t length) const;
        std::vector<std::byte> ReadAll() const;

    private:
        int m_id;
        size_t m_size;
    };


    // the body of an HTTP response, which is read a piece at a time
    class HttpBody
    {
    public:
        explicit HttpBody(int request_id);
        ~HttpBody();

        HttpBody(const HttpBody&) = delete;
        HttpBody& operator=(const HttpBody&) = delete;

        // waits for the next piece; returns null at the end of the body
        std::unique_ptr<Blob> Read();

    private:
        int m_requestId;
        bool m_finished;
    };


    struct HttpResult
    {
        int status;
        std::vector<std::string> headers;
        std::shared_ptr<HttpBody> body;
    };

    // Waits for the status and headers of the response; the request is the JSON object
    // { method, url, headers, followRedirects }. Throws an Exception that IsCanceled if the request was
    // stopped by CancelHttpRequests.
    HttpResult HttpRequest(std::string_view request_json, const void* body, size_t body_size);

    // stops every request that is in progress
    void CancelHttpRequests();
}
