using System.Collections;
using UnityEngine;
using UnityEngine.UI;
using UnityEngine.Events;

/// <summary>
/// Tracks the device's location and compass heading, and converts WGS84
/// coordinates into AR session space aligned to true north.
/// </summary>
public class LocationController : MonoBehaviour
{
    [SerializeField]
    private Text statusText;

    [Tooltip("Fallback location (latitude, longitude) used when location services are unavailable.")]
    public Vector2 viewerLocation = new Vector2(38.89099f, -77.00037f);
    public UnityEvent locationUpdated;

    [SerializeField]
    private Button m_updateLocationButton;

    // Geographic origin of the current fix, kept in double precision.
    public double Latitude { get; private set; }
    public double Longitude { get; private set; }

    // Where the camera was in AR session space when the fix was taken, and the
    // rotation that turns (east, up, north) metres into session space.
    private Vector3 m_originPosition = Vector3.zero;
    private Quaternion m_northRotation = Quaternion.identity;
    private bool m_updating;

    void Awake()
    {
        if (locationUpdated == null) locationUpdated = new UnityEvent();
        Latitude = viewerLocation.x;
        Longitude = viewerLocation.y;
    }

    void Start()
    {
        if (m_updateLocationButton != null) m_updateLocationButton.onClick.AddListener(RequestUpdate);
        RequestUpdate();
    }

    private void RequestUpdate()
    {
        if (!m_updating) StartCoroutine(UpdateLocation());
    }

    /// <summary>Convert a WGS84 coordinate to a position in AR session space.</summary>
    public Vector3 GeoToWorld(double latitude, double longitude, float altitude = 0)
    {
        Vector2 en = GeoMath.EastNorth(latitude, longitude, Latitude, Longitude);
        Vector3 offset = m_northRotation * new Vector3(en.x, 0, en.y);
        return new Vector3(m_originPosition.x + offset.x, altitude, m_originPosition.z + offset.z);
    }

    IEnumerator UpdateLocation()
    {
        m_updating = true;

        if (!Input.location.isEnabledByUser)
        {
            // No location permission (or running in the editor): use the fallback location.
            Latitude = viewerLocation.x;
            Longitude = viewerLocation.y;
            CaptureOrigin(0, false);
            Broadcast("Location: services disabled, using fallback " + Latitude + ", " + Longitude);
            m_updating = false;
            yield break;
        }

        // The compass only reports true heading while location services are running.
        Input.compass.enabled = true;
        Input.location.Start(1f, 1f);

        int maxWait = 20;
        while (Input.location.status == LocationServiceStatus.Initializing && maxWait > 0)
        {
            yield return new WaitForSeconds(1);
            maxWait--;
        }

        if (Input.location.status != LocationServiceStatus.Running)
        {
            SetStatus(maxWait < 1 ? "Location: timed out" : "Location: unable to determine device location");
            Input.location.Stop();
            m_updating = false;
            yield break;
        }

        // Give the compass a moment to settle before reading the heading.
        yield return new WaitForSeconds(0.5f);

        LocationInfo fix = Input.location.lastData;
        Latitude = fix.latitude;
        Longitude = fix.longitude;
        float heading = Input.compass.trueHeading;
        CaptureOrigin(heading, true);

        Broadcast("Location: " + fix.latitude + " " + fix.longitude
            + " (±" + fix.horizontalAccuracy + " m) heading " + heading.ToString("F0") + "°");

        Input.location.Stop();
        m_updating = false;
    }

    // Record the camera pose for this fix so later coordinates are placed relative to it.
    private void CaptureOrigin(float trueHeading, bool hasHeading)
    {
        Camera cam = Camera.main;
        if (cam == null)
        {
            m_originPosition = Vector3.zero;
            m_northRotation = Quaternion.identity;
            return;
        }

        m_originPosition = cam.transform.position;
        // The camera currently faces `trueHeading` degrees clockwise from north, so
        // north in session space is the camera's yaw rotated back by that heading.
        float cameraYaw = cam.transform.eulerAngles.y;
        m_northRotation = hasHeading ? Quaternion.Euler(0, cameraYaw - trueHeading, 0) : Quaternion.identity;
    }

    private void Broadcast(string status)
    {
        SetStatus(status);
        locationUpdated.Invoke();
    }

    private void SetStatus(string status)
    {
        Debug.Log(status);
        if (statusText != null) statusText.text = status;
    }
}
